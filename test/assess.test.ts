import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findingsFor, isFlagged, isFlaggedAudit, meetsThreshold, overallLevel, type FailOn } from '../src/assess.ts';
import type { SkillAuditData } from '../src/skills-sh.ts';

describe('isFlaggedAudit (same rule as the skills CLI)', () => {
  it('flags warn and fail statuses', () => {
    assert.equal(isFlaggedAudit({ risk: 'safe', status: 'warn' }), true);
    assert.equal(isFlaggedAudit({ risk: 'safe', status: 'fail' }), true);
    assert.equal(isFlaggedAudit({ risk: 'safe', status: 'pass' }), false);
  });

  it('flags any alert', () => {
    assert.equal(isFlaggedAudit({ risk: 'safe', alerts: 1 }), true);
    assert.equal(isFlaggedAudit({ risk: 'safe', alerts: 0 }), false);
  });

  it('flags medium, high and critical risk only', () => {
    for (const risk of ['medium', 'high', 'critical'] as const) assert.equal(isFlaggedAudit({ risk }), true);
    for (const risk of ['safe', 'low', 'unknown'] as const) assert.equal(isFlaggedAudit({ risk }), false);
    assert.equal(isFlaggedAudit(undefined), false);
  });

  it('flags a skill when any provider is flagged', () => {
    assert.equal(isFlagged({ ath: { risk: 'safe' }, snyk: { risk: 'medium' } }), true);
    assert.equal(isFlagged({ ath: { risk: 'safe' }, snyk: { risk: 'low' } }), false);
  });
});

describe('overallLevel', () => {
  it('takes the most severe provider risk, Socket included', () => {
    assert.equal(overallLevel({ ath: { risk: 'safe' }, socket: { risk: 'critical', alerts: 1 }, snyk: { risk: 'medium' } }), 'critical');
    assert.equal(overallLevel({ ath: { risk: 'safe' }, socket: { risk: 'safe', alerts: 0 }, snyk: { risk: 'low' } }), 'low');
  });

  it('counts a Socket alert as medium', () => {
    assert.equal(overallLevel({ socket: { risk: 'safe', alerts: 2 } }), 'medium');
  });

  it('counts warn as medium and fail as high', () => {
    assert.equal(overallLevel({ ath: { risk: 'safe', status: 'warn' } }), 'medium');
    assert.equal(overallLevel({ ath: { risk: 'low', status: 'fail' } }), 'high');
  });

  it('uses the detail riskLevel too', () => {
    assert.equal(overallLevel({ snyk: { risk: 'medium', riskLevel: 'CRITICAL' } }), 'critical');
  });

  it('ignores unknown and is undefined without usable data', () => {
    assert.equal(overallLevel({ ath: { risk: 'unknown' } }), undefined);
    assert.equal(overallLevel({}), undefined);
    assert.equal(overallLevel({ ath: { risk: 'unknown' }, snyk: { risk: 'safe' } }), 'safe');
  });
});

describe('meetsThreshold', () => {
  const medium: SkillAuditData = { ath: { risk: 'safe' }, snyk: { risk: 'medium' } };
  const low: SkillAuditData = { ath: { risk: 'safe' }, snyk: { risk: 'low' } };
  const cases: Array<[FailOn, boolean, boolean]> = [
    // failOn, medium skill, low skill
    ['low', true, true],
    ['medium', true, false],
    ['high', false, false],
    ['critical', false, false],
    ['flagged', true, false],
    ['none', false, false],
  ];
  for (const [failOn, forMedium, forLow] of cases) {
    it(`--fail-on ${failOn}`, () => {
      assert.equal(meetsThreshold(medium, failOn), forMedium);
      assert.equal(meetsThreshold(low, failOn), forLow);
    });
  }
});

describe('findingsFor', () => {
  it('builds one finding per flagged provider, like the CLI', () => {
    const data: SkillAuditData = {
      ath: { risk: 'medium', provider: 'Gen Agent Trust Hub', status: 'warn', summary: 'Reads tokens.', riskLevel: 'MEDIUM', categories: ['PROMPT_INJECTION'] },
      socket: { risk: 'safe', alerts: 0, status: 'pass' },
      snyk: { risk: 'critical', status: 'fail', riskLevel: 'CRITICAL', summary: 'Risk: CRITICAL · 1 issue' },
    };
    assert.deepEqual(findingsFor(data, 'acme/skills', 'pdf'), [
      {
        provider: 'Gen Agent Trust Hub',
        status: 'warn',
        severity: 'medium',
        label: 'WARN · MEDIUM',
        summary: 'Reads tokens.',
        categories: ['PROMPT_INJECTION'],
        reviewUrl: 'https://skills.sh/acme/skills/pdf/security/agent-trust-hub',
      },
      {
        provider: 'Snyk',
        status: 'fail',
        severity: 'critical',
        label: 'FAIL · CRITICAL',
        summary: 'Risk: CRITICAL · 1 issue',
        categories: [],
        reviewUrl: 'https://skills.sh/acme/skills/pdf/security/snyk',
      },
    ]);
  });

  it('falls back like the CLI when there are no details', () => {
    const [socket, snyk] = findingsFor(
      { socket: { risk: 'safe', alerts: 1 }, snyk: { risk: 'medium' } },
      'acme/skills',
      'pdf'
    );
    assert.equal(socket?.label, 'WARN · SAFE');
    assert.equal(socket?.summary, '1 alert reported.');
    assert.equal(snyk?.label, 'WARN · MEDIUM');
    assert.equal(snyk?.summary, 'Medium risk reported.');
  });

  it('strips terminal escapes from remote text', () => {
    const [finding] = findingsFor(
      { ath: { risk: 'high', summary: 'ok\x1b[2J\x1b]0;pwned\x07 done\nnext', provider: 'Gen\x1b[31m' } },
      'acme/skills',
      'pdf'
    );
    assert.equal(finding?.summary, 'ok done next');
    assert.equal(finding?.provider, 'Gen');
  });

  it('encodes review URLs', () => {
    const [finding] = findingsFor({ snyk: { risk: 'high' } }, 'acme/my repo', 'a b');
    assert.equal(finding?.reviewUrl, 'https://skills.sh/acme/my%20repo/a%20b/security/snyk');
  });
});
