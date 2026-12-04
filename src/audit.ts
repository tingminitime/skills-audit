// The audit run: check each GitHub repo is public, fetch its audits once,
// and judge every installed skill against the threshold.

import { findingsFor, isFlagged, meetsThreshold, overallLevel, type FailOn, type Finding, type Level } from './assess.ts';
import { checkVisibility } from './github.ts';
import { localUnauditedReason, type AuditTarget, type Unaudited } from './inventory.ts';
import { fetchRepoAudits, type SkillAuditData } from './skills-sh.ts';
import { mapConcurrent } from './util.ts';

export interface AuditedSkill extends AuditTarget {
  /** Audit data from skills.sh; null when the skill is unaudited. */
  data: SkillAuditData | null;
  unaudited: Unaudited | null;
  flagged: boolean;
  level: Level | null;
  findings: Finding[];
  thresholdReached: boolean;
}

export interface AuditOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  details: boolean;
  failOn: FailOn;
  /** Resolved lazily, only when some repo needs a visibility check. */
  getGitHubToken: () => Promise<string | undefined>;
  concurrency?: number;
}

export interface AuditOutcome {
  skills: AuditedSkill[];
  /** At least one repo was looked up and every lookup failed (network, rate limit, skills.sh error). */
  allRequestsFailed: boolean;
}

export async function auditTargets(
  targets: readonly AuditTarget[],
  options: AuditOptions
): Promise<AuditOutcome> {
  const results = new Map<AuditTarget, { data: SkillAuditData | null; unaudited: Unaudited | null }>();
  const byRepo = new Map<string, AuditTarget[]>();

  for (const target of targets) {
    const local = localUnauditedReason(target);
    if (local) {
      results.set(target, { data: null, unaudited: local });
      continue;
    }
    const repo = target.source as string;
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), target]);
  }

  let token: Promise<string | undefined> | undefined;
  const repoOutcomes = await mapConcurrent(
    [...byRepo],
    async ([repo, repoTargets]): Promise<'ok' | 'failed'> => {
      token ??= options.getGitHubToken();
      const visibility = await checkVisibility(repo, {
        fetch: options.fetch,
        timeoutMs: options.timeoutMs,
        token: await token,
      });
      if (visibility.kind !== 'public') {
        for (const target of repoTargets) {
          results.set(target, { data: null, unaudited: { reason: visibility.kind, detail: visibility.detail } });
        }
        return visibility.kind === 'visibility-unknown' ? 'failed' : 'ok';
      }

      const fetched = await fetchRepoAudits(
        repo,
        repoTargets.map((t) => t.auditSlug),
        {
          fetch: options.fetch,
          timeoutMs: options.timeoutMs,
          ...(options.details && { needsDetails: isFlagged }),
          ...(options.concurrency !== undefined && { concurrency: options.concurrency }),
        }
      );
      for (const target of repoTargets) {
        if (!fetched.ok) {
          results.set(target, { data: null, unaudited: { reason: 'api-error', detail: `skills.sh: ${fetched.error}` } });
          continue;
        }
        const data = fetched.audits[target.auditSlug] ?? {};
        results.set(
          target,
          Object.keys(data).length === 0
            ? { data: null, unaudited: { reason: 'no-audit-data', detail: 'skills.sh has no audit for this skill' } }
            : { data, unaudited: null }
        );
      }
      return fetched.ok ? 'ok' : 'failed';
    },
    options.concurrency
  );

  const skills = targets.map((target): AuditedSkill => {
    const { data, unaudited } = results.get(target) ?? { data: null, unaudited: null };
    if (!data) {
      return { ...target, data: null, unaudited, flagged: false, level: null, findings: [], thresholdReached: false };
    }
    const source = target.source as string;
    return {
      ...target,
      data,
      unaudited: null,
      flagged: isFlagged(data),
      level: overallLevel(data) ?? null,
      findings: findingsFor(data, source, target.auditSlug),
      thresholdReached: meetsThreshold(data, options.failOn),
    };
  });

  return {
    skills,
    allRequestsFailed: repoOutcomes.length > 0 && repoOutcomes.every((outcome) => outcome === 'failed'),
  };
}
