import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installed, runCli, type World } from './helpers.ts';

// Public repos with captured skills.sh responses.
const deploy = installed({ name: 'deploy-to-vercel', source: 'vercel-labs/agent-skills' });
const webDesign = installed({ name: 'web-design-guidelines', source: 'vercel-labs/agent-skills', scope: 'project' });
const triage = installed({ name: 'triage', source: 'mattpocock/skills' });
const tdd = installed({ name: 'tdd', source: 'mattpocock/skills', scope: 'project' });
const mediaUse = installed({ name: 'media-use', source: 'heygen-com/hyperframes' });

const world: World = {
  batch: {
    'vercel-labs/agent-skills': { fixture: 'batch-agent-skills' },
    'mattpocock/skills': { fixture: 'batch-flagged-mattpocock' },
    'heygen-com/hyperframes': { fixture: 'batch-flagged-hyperframes' },
  },
  detail: {
    'vercel-labs/agent-skills/deploy-to-vercel': { fixture: 'detail-deploy-to-vercel' },
    'mattpocock/skills/triage': { fixture: 'detail-flagged-mattpocock-triage' },
    'heygen-com/hyperframes/media-use': { fixture: 'detail-flagged-hyperframes-media-use' },
  },
};

function skillsShCalls(result: Awaited<ReturnType<typeof runCli>>) {
  return result.fetch.calls.filter((c) => c.url.hostname.endsWith('skills.sh'));
}

describe('skills-audit', () => {
  it('prints the table, findings, unaudited skills and exits 1 when something is flagged', async () => {
    const result = await runCli([], {
      skills: [
        deploy,
        webDesign,
        triage,
        installed({ name: 'notes', scope: 'project' }),
        installed({ name: 'internal', source: 'acme/private-skills' }),
        installed({ name: 'gitlab-one', source: 'https://gitlab.com/a/b.git', sourceType: 'gitlab' }),
      ],
      world: { ...world, github: { 'acme/private-skills': { status: 404 } } },
    });
    assert.equal(result.code, 1);
    assert.equal(result.stderr, '');
    const out = result.stdout;
    assert.match(out, /^project: .+\/test$/m);
    assert.match(out, /Skill\s+Scope\s+Source\s+Gen\s+Socket\s+Snyk\s+Flagged/);
    assert.match(out, /deploy-to-vercel\s+global\s+vercel-labs\/agent-skills\s+Safe\s+0 alerts\s+Med Risk\s+yes/);
    assert.match(out, /web-design-guidelines\s+project\s+vercel-labs\/agent-skills\s+Safe\s+0 alerts\s+Low Risk\s+no/);
    assert.match(out, /triage · Gen Agent Trust Hub · WARN · MEDIUM · INDIRECT PROMPT INJECTION, DYNAMIC EXECUTION/);
    assert.match(out, /Review: https:\/\/skills\.sh\/mattpocock\/skills\/triage\/security\/agent-trust-hub/);
    assert.match(out, /Not audited:/);
    assert.match(out, /notes\s+project\s+untracked/);
    assert.match(out, /internal\s+global\s+private-or-missing/);
    assert.match(out, /gitlab-one\s+global\s+non-github\s+source type: gitlab/);
    assert.match(out, /6 skills: 3 audited, 2 flagged, 3 not audited\. --fail-on flagged: threshold reached\./);
  });

  it('never sends a private or unconfirmed repo to skills.sh', async () => {
    const result = await runCli([], {
      skills: [
        installed({ name: 'a', source: 'acme/private-skills' }),
        installed({ name: 'b', source: 'acme/secret-skills' }),
        installed({ name: 'c', source: 'acme/rate-limited' }),
      ],
      world: {
        github: {
          'acme/private-skills': { json: { private: true } },
          'acme/secret-skills': { status: 404 },
          'acme/rate-limited': { status: 403 },
        },
      },
    });
    assert.deepEqual(skillsShCalls(result), []);
    assert.equal(result.code, 0);
  });

  it('audits a skill installed in both scopes once', async () => {
    const result = await runCli([], {
      skills: [installed({ name: 'my-tdd', renamedFrom: 'tdd', source: 'mattpocock/skills', scope: 'project' }), { ...tdd, scope: 'global' }],
      world,
    });
    assert.equal(skillsShCalls(result).length, 1);
    assert.equal(skillsShCalls(result)[0]?.url.searchParams.get('skills'), 'tdd');
    assert.match(result.stdout, /my-tdd, tdd \(tdd\)\s+global, project\s+mattpocock\/skills/);
  });

  it('shows renamed and missing skills', async () => {
    const result = await runCli([], {
      skills: [installed({ name: 'my-triage', renamedFrom: 'triage', source: 'mattpocock/skills', status: 'missing', agents: [] })],
      world,
    });
    assert.match(result.stdout, /my-triage \(triage\) \(missing\)\s+global/);
  });

  describe('--fail-on', () => {
    const cases: Array<[string, number]> = [
      ['none', 0],
      ['high', 1], // media-use: Socket critical
      ['critical', 1],
      ['medium', 1],
      ['flagged', 1],
    ];
    for (const [level, code] of cases) {
      it(`${level} → exit ${code}`, async () => {
        assert.equal((await runCli(['--fail-on', level], { skills: [mediaUse], world })).code, code);
      });
    }

    it('does not trip on a level below the threshold', async () => {
      // triage: Gen medium, Snyk medium, warn statuses → medium
      assert.equal((await runCli(['--fail-on', 'high'], { skills: [triage], world })).code, 0);
      assert.equal((await runCli(['--fail-on', 'low'], { skills: [tdd], world })).code, 1);
      assert.equal((await runCli(['--fail-on', 'medium'], { skills: [tdd], world })).code, 0);
    });

    it('rejects unknown levels', async () => {
      const result = await runCli(['--fail-on', 'spicy']);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /--fail-on must be one of/);
    });
  });

  describe('scopes and project directory', () => {
    it('lists both scopes from the current directory by default', async () => {
      const result = await runCli([]);
      assert.deepEqual(result.listSkills.calls, [{ cwd: import.meta.dirname, scope: 'all' }]);
    });

    it('-g lists global only and prints no project line', async () => {
      const result = await runCli(['-g']);
      assert.equal(result.listSkills.calls[0]?.scope, 'global');
      assert.doesNotMatch(result.stdout, /project:/);
    });

    it('-p lists project only; -g -p lists both', async () => {
      assert.equal((await runCli(['-p'])).listSkills.calls[0]?.scope, 'project');
      assert.equal((await runCli(['-g', '-p'])).listSkills.calls[0]?.scope, 'all');
    });

    it('-C sets the project directory', async () => {
      const result = await runCli(['-C', '..']);
      assert.equal(result.listSkills.calls[0]?.cwd, new URL('..', import.meta.url).pathname.replace(/\/$/, ''));
    });

    it('-g with -C is an error', async () => {
      const result = await runCli(['-g', '-C', '.']);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /--project-dir only applies to project skills/);
      assert.equal(result.listSkills.calls.length, 0);
    });

    it('a missing project directory is an error', async () => {
      const result = await runCli(['-C', 'does-not-exist']);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /project directory not found/);
    });

    it('says when the project has no skills', async () => {
      const result = await runCli([], { skills: [deploy], world });
      assert.match(result.stdout, /No project skills in this directory\./);
    });
  });

  describe('DO_NOT_TRACK / DISABLE_TELEMETRY', () => {
    for (const [name, value] of [['DO_NOT_TRACK', '1'], ['DISABLE_TELEMETRY', 'yes'], ['DO_NOT_TRACK', ' TRUE ']]) {
      it(`${name}=${JSON.stringify(value)} stops before any request`, async () => {
        const result = await runCli([], { skills: [deploy], world, env: { [name as string]: value } });
        assert.equal(result.code, 2);
        assert.match(result.stderr, new RegExp(`${name}= skills-audit`));
        assert.equal(result.fetch.calls.length, 0);
        assert.equal(result.listSkills.calls.length, 0);
      });
    }

    for (const value of ['0', 'false', 'FALSE', '']) {
      it(`DO_NOT_TRACK=${JSON.stringify(value)} does not opt out`, async () => {
        assert.equal((await runCli(['--fail-on', 'none'], { skills: [deploy], world, env: { DO_NOT_TRACK: value } })).code, 0);
      });
    }
  });

  describe('failures', () => {
    it('exits 2 when every request fails', async () => {
      const result = await runCli([], {
        skills: [deploy, triage],
        world: { github: { 'vercel-labs/agent-skills': 'network-error', 'mattpocock/skills': { status: 403 } } },
      });
      assert.equal(result.code, 2);
      assert.match(result.stderr, /every GitHub or skills\.sh request failed/);
      assert.match(result.stdout, /visibility-unknown/);
    });

    it('fails open when only some requests fail', async () => {
      const result = await runCli(['--fail-on', 'none'], {
        skills: [deploy, triage],
        world: { ...world, batch: { ...world.batch, 'mattpocock/skills': { status: 500 } } },
      });
      assert.equal(result.code, 0);
      assert.match(result.stdout, /triage\s+global\s+api-error\s+skills\.sh: HTTP 500/);
    });

    it('times out a hanging skills.sh request', async () => {
      const result = await runCli(['--timeout', '30'], {
        skills: [deploy],
        world: { batch: { 'vercel-labs/agent-skills': 'hang' } },
      });
      assert.equal(result.code, 2);
      assert.match(result.stdout, /api-error\s+skills\.sh: timed out/);
    });

    it('lists skills skills.sh has no audit for', async () => {
      const result = await runCli([], { skills: [installed({ name: 'ghost', source: 'vercel-labs/agent-skills' })], world });
      assert.equal(result.code, 0);
      assert.match(result.stdout, /ghost\s+global\s+no-audit-data/);
    });

    it('exits 2 when listSkills throws', async () => {
      const result = await runCli([], { listError: new Error('invalid lock file') });
      assert.equal(result.code, 2);
      assert.match(result.stderr, /could not list installed skills: invalid lock file/);
    });

    it('rejects a bad timeout', async () => {
      assert.equal((await runCli(['--timeout', '1.5'])).code, 2);
      assert.equal((await runCli(['--timeout', '0'])).code, 2);
    });

    it('rejects unknown options', async () => {
      const result = await runCli(['--bogus']);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /Run skills-audit --help/);
    });
  });

  it('--no-details makes no detail requests', async () => {
    const result = await runCli(['--no-details'], { skills: [triage], world });
    assert.deepEqual(skillsShCalls(result).map((c) => c.url.pathname), ['/tele/audit']);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /triage · Gen Agent Trust Hub · WARN · MEDIUM\n  Medium risk reported\./);
  });

  it('sends the GitHub token to GitHub only', async () => {
    const result = await runCli([], { skills: [deploy], world, env: { GH_TOKEN: 'tok' } });
    for (const call of result.fetch.calls) {
      assert.equal(call.headers.authorization, call.url.hostname === 'api.github.com' ? 'Bearer tok' : undefined);
    }
  });

  it('--json matches the agreed shape and the CLI security field', async () => {
    const result = await runCli(['--json'], {
      skills: [deploy, installed({ name: 'notes', scope: 'project' })],
      world,
    });
    assert.equal(result.code, 1);
    const json = JSON.parse(result.stdout);
    assert.equal(json.projectDir, import.meta.dirname);
    assert.equal(json.failOn, 'flagged');
    assert.equal(json.thresholdReached, true);
    assert.deepEqual(json.skills[0], {
      name: 'deploy-to-vercel',
      auditSlug: 'deploy-to-vercel',
      source: 'vercel-labs/agent-skills',
      scopes: ['global'],
      status: 'tracked',
      level: 'medium',
      security: {
        gen: 'safe',
        socket: '0 alerts',
        snyk: 'medium',
        flagged: true,
        findings: [
          {
            provider: 'Snyk',
            status: 'warn',
            severity: 'medium',
            summary: 'Risk: MEDIUM · 1 issue',
            reviewUrl: 'https://skills.sh/vercel-labs/agent-skills/deploy-to-vercel/security/snyk',
          },
        ],
        details: 'https://skills.sh/vercel-labs/agent-skills',
      },
      unaudited: null,
    });
    assert.deepEqual(json.skills[1], {
      name: 'notes',
      auditSlug: 'notes',
      source: null,
      scopes: ['project'],
      status: 'untracked',
      level: null,
      security: null,
      unaudited: { reason: 'untracked', detail: 'not recorded in a skills lock file' },
    });
  });

  it('--help and --version', async () => {
    assert.match((await runCli(['--help'])).stdout, /Usage: skills-audit/);
    assert.equal((await runCli(['-v'])).stdout, '0.0.0-test\n');
  });
});
