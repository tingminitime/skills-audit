// Argument parsing, validation and exit codes. `run` takes every outside
// dependency as a parameter so tests can drive the whole command.

import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { FAIL_ON, type FailOn } from './assess.ts';
import { auditTargets } from './audit.ts';
import { resolveGitHubToken } from './github.ts';
import { groupInstalled, loadInstalled, type ListSkillsFn, type ScopeSelection } from './inventory.ts';
import { makeStyle, renderJson, renderText, type Report } from './render.ts';
import { describeError } from './util.ts';

export const EXIT_OK = 0;
export const EXIT_THRESHOLD = 1;
export const EXIT_ERROR = 2;

export interface Deps {
  listSkills: ListSkillsFn;
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Whether stdout takes colors (a TTY that has colors and no NO_COLOR). */
  color: boolean;
  /** `gh auth token`, used when GH_TOKEN and GITHUB_TOKEN are unset. */
  ghToken: () => Promise<string | undefined>;
  version: string;
}

const HELP = `Usage: skills-audit [options]

List the skills.sh security audit results (Gen Agent Trust Hub, Socket, Snyk)
of your installed global and project skills.

Options:
  -g, --global              Only global skills
  -p, --project             Only project skills
  -C, --project-dir <path>  Project directory to check (default: current directory)
      --json                Print JSON
      --fail-on <level>     Exit 1 when any skill reaches this level:
                            low, medium, high, critical, flagged, none (default: flagged)
      --no-details          Skip the per-skill detail requests for flagged skills
      --timeout <ms>        Timeout of each request (default: 10000)
  -h, --help                Show this help
  -v, --version             Show the version

Exit codes: 0 threshold not reached, 1 threshold reached, 2 error.
Only repos GitHub confirms are public are sent to skills.sh.
`;

class UsageError extends Error {}

interface Options {
  scope: ScopeSelection;
  projectDir: string | undefined;
  json: boolean;
  failOn: FailOn;
  details: boolean;
  timeoutMs: number;
}

function parseOptions(argv: readonly string[]): Options | 'help' | 'version' {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        global: { type: 'boolean', short: 'g' },
        project: { type: 'boolean', short: 'p' },
        'project-dir': { type: 'string', short: 'C' },
        json: { type: 'boolean' },
        'fail-on': { type: 'string' },
        'no-details': { type: 'boolean' },
        timeout: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(describeError(error));
  }
  if (values.help) return 'help';
  if (values.version) return 'version';

  const scope: ScopeSelection =
    values.global && !values.project ? 'global' : values.project && !values.global ? 'project' : 'all';
  if (scope === 'global' && values['project-dir'] !== undefined) {
    throw new UsageError('--project-dir only applies to project skills; it cannot be used with --global alone');
  }

  const failOn = values['fail-on'] ?? 'flagged';
  if (!(FAIL_ON as readonly string[]).includes(failOn)) {
    throw new UsageError(`--fail-on must be one of: ${FAIL_ON.join(', ')}`);
  }

  const timeoutText = values.timeout ?? '10000';
  const timeoutMs = Number(timeoutText);
  if (!/^\d+$/.test(timeoutText) || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new UsageError('--timeout must be a positive whole number of milliseconds');
  }

  return {
    scope,
    projectDir: values['project-dir'],
    json: values.json ?? false,
    failOn: failOn as FailOn,
    details: !values['no-details'],
    timeoutMs,
  };
}

/** The skills CLI's opt-out rule: set, and not `0` or `false`. */
function isOptOut(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false';
}

function optOutMessage(variable: string): string {
  return `skills-audit: ${variable} is set, which turns off skills.sh audit requests (the skills CLI does the same).
To audit anyway, clear it for this run:
  macOS / Linux:  ${variable}= skills-audit …
  PowerShell:     $env:${variable} = $null; skills-audit …   (clears it for this session)
`;
}

export async function run(argv: readonly string[], deps: Deps): Promise<number> {
  let options: Options | 'help' | 'version';
  try {
    options = parseOptions(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    deps.stderr(`skills-audit: ${error.message}\nRun skills-audit --help for usage.\n`);
    return EXIT_ERROR;
  }
  if (options === 'help') {
    deps.stdout(HELP);
    return EXIT_OK;
  }
  if (options === 'version') {
    deps.stdout(`${deps.version}\n`);
    return EXIT_OK;
  }

  for (const variable of ['DISABLE_TELEMETRY', 'DO_NOT_TRACK']) {
    if (isOptOut(deps.env[variable])) {
      deps.stderr(optOutMessage(variable));
      return EXIT_ERROR;
    }
  }

  const listsProject = options.scope !== 'global';
  const projectDir = resolve(deps.cwd, options.projectDir ?? '.');
  if (listsProject) {
    const info = await stat(projectDir).catch(() => null);
    if (!info?.isDirectory()) {
      deps.stderr(`skills-audit: project directory not found: ${projectDir}\n`);
      return EXIT_ERROR;
    }
  }

  let installed;
  try {
    installed = await loadInstalled(deps.listSkills, options.scope, projectDir);
  } catch (error) {
    deps.stderr(`skills-audit: could not list installed skills: ${describeError(error)}\n`);
    return EXIT_ERROR;
  }

  const outcome = await auditTargets(groupInstalled(installed), {
    fetch: deps.fetch,
    timeoutMs: options.timeoutMs,
    details: options.details,
    failOn: options.failOn,
    getGitHubToken: () => resolveGitHubToken(deps.env, deps.ghToken),
  });

  const report: Report = {
    scope: options.scope,
    projectDir: listsProject ? projectDir : null,
    projectEmpty: listsProject && !installed.some((skill) => skill.scope === 'project'),
    failOn: options.failOn,
    thresholdReached: outcome.skills.some((skill) => skill.thresholdReached),
    skills: outcome.skills,
  };

  deps.stdout(options.json ? renderJson(report) : renderText(report, makeStyle(deps.color)));

  if (outcome.allRequestsFailed) {
    deps.stderr('skills-audit: every GitHub or skills.sh request failed; no skill could be audited.\n');
    return EXIT_ERROR;
  }
  return report.thresholdReached ? EXIT_THRESHOLD : EXIT_OK;
}
