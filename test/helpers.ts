// Test doubles: a fake network (GitHub + skills.sh) driven by fixtures, a fake
// listSkills, and a runner for the whole command.

import { readFileSync } from 'node:fs';
import type { InstalledSkillInfo, ListOptions, ListResult } from 'skills';
import { run, type Deps } from '../src/cli.ts';

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/skills-sh/${name}.json`, import.meta.url), 'utf8'));
}

/** An installed skill as listSkills reports it; `source` + `sourceType` make it tracked. */
export function installed(
  fields: Partial<InstalledSkillInfo> & { name: string; sourceType?: string }
): InstalledSkillInfo {
  const { sourceType, ...rest } = fields;
  const scope = rest.scope ?? 'global';
  return {
    description: '',
    scope,
    path: `/fake/${scope}/${rest.name}`,
    agents: ['Claude Code'],
    status: rest.source ? 'tracked' : 'untracked',
    targets: [],
    ...(rest.source && { lock: { sourceType: (sourceType ?? 'github') as never } }),
    ...rest,
  } as InstalledSkillInfo;
}

export function fakeListSkills(skills: InstalledSkillInfo[], error?: Error) {
  const calls: ListOptions[] = [];
  const fn = async (options: ListOptions): Promise<ListResult> => {
    calls.push(options);
    if (error) throw error;
    const scope = options.scope ?? 'all';
    return {
      skills: skills.filter((s) => scope === 'all' || s.scope === scope),
      lockFiles: { project: '/fake/skills-lock.json', global: '/fake/.skill-lock.json' },
    };
  };
  return Object.assign(fn, { calls });
}

/** What a fake endpoint does: serve a fixture or a JSON body, return a status, fail, or hang until aborted. */
export type Reply =
  | { fixture: string }
  | { json: unknown; status?: number }
  | { status: number }
  | 'network-error'
  | 'hang';

export interface World {
  /** owner/repo → GitHub /repos reply; unlisted repos are public. */
  github?: Record<string, Reply>;
  /** owner/repo → batch reply; unlisted repos get `{}` for every slug. */
  batch?: Record<string, Reply>;
  /** owner/repo/slug → detail reply; unlisted ones are 404. */
  detail?: Record<string, Reply>;
}

export interface Call {
  url: URL;
  headers: Record<string, string>;
}

export function fakeFetch(world: World) {
  const calls: Call[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    calls.push({ url, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    const reply = route(world, url);
    if (reply === 'network-error') {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) });
    }
    if (reply === 'hang') {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    if ('fixture' in reply) return Response.json(fixture(reply.fixture));
    if ('json' in reply) return Response.json(reply.json, { status: reply.status ?? 200 });
    return new Response('error', { status: reply.status });
  };
  return Object.assign(fn as typeof fetch, { calls });
}

function route(world: World, url: URL): Reply {
  if (url.hostname === 'api.github.com') {
    const repo = url.pathname.replace(/^\/repos\//, '');
    return world.github?.[repo] ?? { json: { full_name: repo, private: false } };
  }
  if (url.hostname === 'www.skills.sh' && url.pathname === '/tele/audit') {
    const repo = url.searchParams.get('source') ?? '';
    const reply = world.batch?.[repo];
    if (reply) return reply;
    const empty = Object.fromEntries((url.searchParams.get('skills') ?? '').split(',').map((s) => [s, {}]));
    return { json: empty };
  }
  if (url.hostname === 'skills.sh' && url.pathname.startsWith('/api/v1/skills/audit/')) {
    const [source, slug] = url.pathname.slice('/api/v1/skills/audit/'.length).split('/').map(decodeURIComponent);
    return world.detail?.[`${source}/${slug}`] ?? { json: fixture('detail-nonexistent-skill'), status: 404 };
  }
  throw new Error(`unexpected request: ${url}`);
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  fetch: ReturnType<typeof fakeFetch>;
  listSkills: ReturnType<typeof fakeListSkills>;
}

export async function runCli(
  argv: string[],
  setup: { skills?: InstalledSkillInfo[]; listError?: Error; world?: World; env?: NodeJS.ProcessEnv; cwd?: string; ghToken?: string } = {}
): Promise<RunResult> {
  let stdout = '';
  let stderr = '';
  const fetch = fakeFetch(setup.world ?? {});
  const listSkills = fakeListSkills(setup.skills ?? [], setup.listError);
  const deps: Deps = {
    listSkills,
    fetch,
    env: setup.env ?? {},
    cwd: setup.cwd ?? import.meta.dirname,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    color: false,
    ghToken: async () => setup.ghToken,
    version: '0.0.0-test',
  };
  const code = await run(argv, deps);
  return { code, stdout, stderr, fetch, listSkills };
}
