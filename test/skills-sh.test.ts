import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isFlagged } from '../src/assess.ts';
import { fetchRepoAudits, repoUrl } from '../src/skills-sh.ts';
import { fakeFetch } from './helpers.ts';

const opts = (fetch: typeof globalThis.fetch, extra = {}) => ({ fetch, timeoutMs: 1000, needsDetails: isFlagged, ...extra });

describe('fetchRepoAudits', () => {
  it('sends one batch request and fetches details only for flagged skills', async () => {
    const fetch = fakeFetch({
      batch: { 'mattpocock/skills': { fixture: 'batch-flagged-mattpocock' } },
      detail: { 'mattpocock/skills/triage': { fixture: 'detail-flagged-mattpocock-triage' } },
    });
    const result = await fetchRepoAudits('mattpocock/skills', ['triage', 'tdd', 'triage'], opts(fetch));
    assert.ok(result.ok);

    const [batch, ...details] = fetch.calls;
    assert.equal(`${batch?.url.origin}${batch?.url.pathname}`, 'https://www.skills.sh/tele/audit');
    assert.equal(batch?.url.searchParams.get('source'), 'mattpocock/skills');
    assert.equal(batch?.url.searchParams.get('skills'), 'triage,tdd');
    assert.deepEqual(
      details.map((c) => c.url.href),
      ['https://skills.sh/api/v1/skills/audit/mattpocock%2Fskills/triage']
    );

    const triage = result.audits.triage;
    assert.equal(triage?.ath?.status, 'warn');
    assert.equal(triage?.ath?.riskLevel, 'MEDIUM');
    assert.deepEqual(triage?.ath?.categories, [
      'INDIRECT_PROMPT_INJECTION',
      'DYNAMIC_EXECUTION',
      'COMMAND_EXECUTION',
      'REMOTE_CODE_EXECUTION',
    ]);
    assert.equal(result.audits.tdd?.snyk?.risk, 'low');
    assert.equal(result.audits.tdd?.snyk?.status, undefined);
  });

  it('keeps Socket risk and alerts from the batch and ignores unknown detail providers', async () => {
    const fetch = fakeFetch({
      batch: {
        'heygen-com/hyperframes': { fixture: 'batch-flagged-hyperframes' },
        'vercel-labs/agent-skills': { fixture: 'batch-agent-skills' },
      },
      detail: {
        'heygen-com/hyperframes/media-use': { fixture: 'detail-flagged-hyperframes-media-use' },
        'vercel-labs/agent-skills/deploy-to-vercel': { fixture: 'detail-deploy-to-vercel' },
      },
    });
    const media = await fetchRepoAudits('heygen-com/hyperframes', ['media-use'], opts(fetch));
    assert.ok(media.ok);
    assert.deepEqual(
      { risk: media.audits['media-use']?.socket?.risk, alerts: media.audits['media-use']?.socket?.alerts, status: media.audits['media-use']?.socket?.status, summary: media.audits['media-use']?.socket?.summary },
      { risk: 'critical', alerts: 1, status: 'warn', summary: '1 alert: gptAnomaly' }
    );

    const deploy = await fetchRepoAudits('vercel-labs/agent-skills', ['deploy-to-vercel'], opts(fetch));
    assert.ok(deploy.ok);
    assert.deepEqual(Object.keys(deploy.audits['deploy-to-vercel'] ?? {}), ['ath', 'socket', 'snyk']);
  });

  it('skips detail requests when details are off', async () => {
    const fetch = fakeFetch({ batch: { 'mattpocock/skills': { fixture: 'batch-flagged-mattpocock' } } });
    const result = await fetchRepoAudits('mattpocock/skills', ['triage'], opts(fetch, { needsDetails: undefined }));
    assert.ok(result.ok);
    assert.equal(fetch.calls.length, 1);
    assert.equal(result.audits.triage?.ath?.risk, 'medium');
  });

  it('keeps the batch data when the detail request fails', async () => {
    const fetch = fakeFetch({
      batch: { '101-skills/superpowers': { fixture: 'batch-flagged-101skills' } },
      detail: { '101-skills/superpowers/ai-image-generation': { status: 500 } },
    });
    const result = await fetchRepoAudits('101-skills/superpowers', ['ai-image-generation'], opts(fetch));
    assert.ok(result.ok);
    assert.equal(result.audits['ai-image-generation']?.snyk?.risk, 'critical');
    assert.equal(result.audits['ai-image-generation']?.snyk?.status, undefined);
  });

  it('maps a skill skills.sh does not know to {}', async () => {
    const fetch = fakeFetch({ batch: { 'acme/nothing': { fixture: 'batch-nonexistent-repo' } } });
    const result = await fetchRepoAudits('acme/nothing', ['web-design-guidelines', 'other'], opts(fetch));
    assert.deepEqual(result, { ok: true, audits: { 'web-design-guidelines': {}, other: {} } });
  });

  it('reports HTTP errors, network errors, timeouts and bad bodies', async () => {
    const cases = [
      [{ status: 503 }, 'HTTP 503'],
      ['network-error', 'fetch failed (ENOTFOUND)'],
      ['hang', 'timed out'],
      [{ json: ['not', 'an', 'object'] }, 'unexpected response'],
    ] as const;
    for (const [reply, error] of cases) {
      const fetch = fakeFetch({ batch: { 'acme/skills': reply } });
      const result = await fetchRepoAudits('acme/skills', ['pdf'], opts(fetch, { timeoutMs: 20 }));
      assert.deepEqual(result, { ok: false, error });
    }
  });

  it('makes no request for an empty slug list', async () => {
    const fetch = fakeFetch({});
    assert.deepEqual(await fetchRepoAudits('acme/skills', [], opts(fetch)), { ok: true, audits: {} });
    assert.equal(fetch.calls.length, 0);
  });

  it('treats unrecognized risk values as unknown', async () => {
    const fetch = fakeFetch({ batch: { 'acme/skills': { json: { pdf: { ath: { risk: 'spicy' }, snyk: 'nope' } } } } });
    const result = await fetchRepoAudits('acme/skills', ['pdf'], opts(fetch));
    assert.deepEqual(result, { ok: true, audits: { pdf: { ath: { risk: 'unknown' } } } });
  });
});

describe('repoUrl', () => {
  it('encodes each path segment', () => {
    assert.equal(repoUrl('acme/my skills'), 'https://skills.sh/acme/my%20skills');
  });
});
