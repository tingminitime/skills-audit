import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkVisibility, resolveGitHubToken } from '../src/github.ts';
import { fakeFetch, type Reply } from './helpers.ts';

async function visibility(reply: Reply, token?: string) {
  const fetch = fakeFetch({ github: { 'acme/skills': reply } });
  const result = await checkVisibility('acme/skills', { fetch, timeoutMs: 20, ...(token && { token }) });
  return { result, fetch };
}

describe('checkVisibility', () => {
  it('is public only on an explicit private: false', async () => {
    assert.deepEqual((await visibility({ json: { private: false } })).result, { kind: 'public' });
    assert.equal((await visibility({ json: { private: true } })).result.kind, 'private-or-missing');
    assert.equal((await visibility({ json: {} })).result.kind, 'visibility-unknown');
  });

  it('treats 404 as private or missing', async () => {
    assert.deepEqual((await visibility({ status: 404 })).result, {
      kind: 'private-or-missing',
      detail: 'not found on GitHub',
    });
  });

  it('treats rate limits, server errors, network errors and timeouts as unknown', async () => {
    for (const reply of [{ status: 403 }, { status: 429 }, { status: 502 }, 'network-error', 'hang'] as Reply[]) {
      assert.equal((await visibility(reply)).result.kind, 'visibility-unknown', JSON.stringify(reply));
    }
  });

  it('sends the token to api.github.com only as a bearer header', async () => {
    const { fetch } = await visibility({ json: { private: false } }, 'tok123');
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0]?.url.href, 'https://api.github.com/repos/acme/skills');
    assert.equal(fetch.calls[0]?.headers.authorization, 'Bearer tok123');
  });

  it('retries without a rejected token', async () => {
    const fetch = fakeFetch({});
    let call = 0;
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      call++;
      await fetch(input, init);
      return call === 1 ? new Response('', { status: 401 }) : Response.json({ private: false });
    }) as typeof globalThis.fetch;
    const result = await checkVisibility('acme/skills', { fetch: flaky, timeoutMs: 1000, token: 'stale' });
    assert.deepEqual(result, { kind: 'public' });
    assert.equal(fetch.calls[1]?.headers.authorization, undefined);
  });

  it('does not request names that are not owner/repo', async () => {
    const fetch = fakeFetch({});
    const result = await checkVisibility('../../evil', { fetch, timeoutMs: 1000 });
    assert.equal(result.kind, 'visibility-unknown');
    assert.equal(fetch.calls.length, 0);
  });
});

describe('resolveGitHubToken', () => {
  const gh = async () => 'from-gh';
  it('prefers GH_TOKEN, then GITHUB_TOKEN, then gh auth token', async () => {
    assert.equal(await resolveGitHubToken({ GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }, gh), 'a');
    assert.equal(await resolveGitHubToken({ GITHUB_TOKEN: 'b' }, gh), 'b');
    assert.equal(await resolveGitHubToken({ GH_TOKEN: '  ' }, gh), 'from-gh');
    assert.equal(await resolveGitHubToken({}, async () => undefined), undefined);
  });
});
