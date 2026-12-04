// Judging audit data: flagged (same rule as the skills CLI), overall level,
// threshold, and the findings shown for flagged skills.

import { PROVIDERS, providerReviewUrl, type PartnerAudit, type Provider, type SkillAuditData } from './skills-sh.ts';
import { sanitize } from './util.ts';

/** Risk levels a skill can reach, least to most severe. */
export const LEVELS = ['safe', 'low', 'medium', 'high', 'critical'] as const;
export type Level = (typeof LEVELS)[number];

export const FAIL_ON = ['low', 'medium', 'high', 'critical', 'flagged', 'none'] as const;
export type FailOn = (typeof FAIL_ON)[number];

const FLAGGED_RISKS: ReadonlySet<string> = new Set(['medium', 'high', 'critical']);

/** The skills CLI's isFlaggedAudit: warn/fail status, any alert, or medium risk or worse. */
export function isFlaggedAudit(audit: PartnerAudit | undefined): audit is PartnerAudit {
  if (!audit) return false;
  return (
    audit.status === 'warn' ||
    audit.status === 'fail' ||
    (audit.alerts ?? 0) > 0 ||
    FLAGGED_RISKS.has(audit.risk)
  );
}

export function isFlagged(data: SkillAuditData): boolean {
  return PROVIDERS.some((p) => isFlaggedAudit(data[p.key]));
}

function rank(level: Level): number {
  return LEVELS.indexOf(level);
}

function asLevel(value: string | undefined): Level | undefined {
  const lower = value?.toLowerCase();
  return (LEVELS as readonly string[]).includes(lower ?? '') ? (lower as Level) : undefined;
}

/**
 * The most severe of every provider's risk (and detail riskLevel), where any
 * Socket alert counts as medium, a warn status as medium and a fail status as
 * high. Undefined when no provider gave a usable result.
 */
export function overallLevel(data: SkillAuditData): Level | undefined {
  let worst: Level | undefined;
  const consider = (level: Level | undefined): void => {
    if (level && (worst === undefined || rank(level) > rank(worst))) worst = level;
  };
  for (const { key } of PROVIDERS) {
    const audit = data[key];
    if (!audit) continue;
    consider(asLevel(audit.risk));
    consider(asLevel(audit.riskLevel));
    if ((audit.alerts ?? 0) > 0) consider('medium');
    if (audit.status === 'warn') consider('medium');
    if (audit.status === 'fail') consider('high');
  }
  return worst;
}

/** Whether an audited skill trips the `--fail-on` threshold. */
export function meetsThreshold(data: SkillAuditData, failOn: FailOn): boolean {
  if (failOn === 'none') return false;
  if (failOn === 'flagged') return isFlagged(data);
  const level = overallLevel(data);
  return level !== undefined && rank(level) >= rank(failOn);
}

export interface Finding {
  provider: string;
  status: string;
  severity: string;
  /** `STATUS · SEVERITY`, or just `STATUS` when they match or severity is unknown. */
  label: string;
  summary: string;
  categories: string[];
  reviewUrl: string;
}

/** One finding per flagged provider, built exactly as the skills CLI does. */
export function findingsFor(data: SkillAuditData, source: string, slug: string): Finding[] {
  return PROVIDERS.flatMap((meta: Provider): Finding[] => {
    const audit = data[meta.key];
    if (!isFlaggedAudit(audit)) return [];
    const status = sanitize((audit.status ?? 'warn').toLowerCase()) || 'warn';
    const severity = sanitize((audit.riskLevel ?? audit.risk).toLowerCase()) || 'unknown';
    return [
      {
        provider: sanitize(audit.provider ?? meta.label),
        status,
        severity,
        label: findingLabel(status, severity),
        summary: sanitize(findingSummary(audit)),
        categories: (audit.categories ?? []).map(sanitize).filter(Boolean),
        reviewUrl: providerReviewUrl(source, slug, meta),
      },
    ];
  });
}

function findingLabel(status: string, severity: string): string {
  const upperStatus = status.toUpperCase();
  const upperSeverity = severity.toUpperCase();
  return upperSeverity === 'UNKNOWN' || upperSeverity === upperStatus
    ? upperStatus
    : `${upperStatus} · ${upperSeverity}`;
}

function findingSummary(audit: PartnerAudit): string {
  if (audit.summary) return audit.summary;
  const alerts = audit.alerts ?? 0;
  if (alerts > 0) return `${alerts} alert${alerts === 1 ? '' : 's'} reported.`;
  return `${audit.risk.charAt(0).toUpperCase()}${audit.risk.slice(1)} risk reported.`;
}
