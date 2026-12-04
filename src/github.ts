// Confirms a GitHub repo is public before its name is sent to skills.sh.
// Only an explicit `"private": false` counts as public.

import { execFile } from 'node:child_process';
import { describeError } from './util.ts';

const API_URL = 'https://api.github.com/repos';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export type Visibility =
  | { kind: 'public' }
  | { kind: 'private-or-missing'; detail: string }
  | { kind: 'visibility-unknown'; detail: string };

export interface VisibilityOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  /** Sent only to api.github.com; raises the rate limit and is not required. */
  token?: string;
}

export async function checkVisibility(repo: string, options: VisibilityOptions): Promise<Visibility> {
  if (!REPO_RE.test(repo)) return { kind: 'visibility-unknown', detail: 'not an owner/repo name' };

  let response = await request(repo, options, options.token);
  if (response instanceof Response && response.status === 401 && options.token) {
    // A stale token should not hide a public repo: retry without it.
    response = await request(repo, options, undefined);
  }
  if (!(response instanceof Response)) return { kind: 'visibility-unknown', detail: response.error };

  if (response.status === 404) return { kind: 'private-or-missing', detail: 'not found on GitHub' };
  if (response.status === 403 || response.status === 429) {
    return { kind: 'visibility-unknown', detail: `GitHub rate limit or access denied (HTTP ${response.status})` };
  }
  if (!response.ok) return { kind: 'visibility-unknown', detail: `GitHub HTTP ${response.status}` };

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    return { kind: 'visibility-unknown', detail: describeError(error) };
  }
  const isPrivate = (body as { private?: unknown } | null)?.private;
  if (isPrivate === false) return { kind: 'public' };
  if (isPrivate === true) return { kind: 'private-or-missing', detail: 'private repo' };
  return { kind: 'visibility-unknown', detail: 'GitHub did not report visibility' };
}

async function request(
  repo: string,
  options: VisibilityOptions,
  token: string | undefined
): Promise<Response | { error: string }> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'skills-audit',
    'x-github-api-version': '2022-11-28',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    return await options.fetch(`${API_URL}/${repo}`, {
      headers,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    return { error: describeError(error) };
  }
}

/** GH_TOKEN, then GITHUB_TOKEN, then `gh auth token`; undefined when none is available. */
export async function resolveGitHubToken(
  env: NodeJS.ProcessEnv,
  ghToken: () => Promise<string | undefined> = ghAuthToken
): Promise<string | undefined> {
  const fromEnv = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  return ghToken();
}

/** The github.com token of a logged-in `gh`, or undefined when gh is missing or logged out. */
export function ghAuthToken(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['auth', 'token', '--hostname', 'github.com'],
      { timeout: 5000, windowsHide: true },
      (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined)
    );
  });
}
