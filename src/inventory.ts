// Installed skills from the `skills` package's listSkills API (see ADR 0001),
// merged so a skill installed in several scopes is audited once.

import type { InstalledSkillInfo, ListOptions, ListResult } from 'skills';

export type ListSkillsFn = (options: ListOptions) => Promise<ListResult>;
export type Scope = InstalledSkillInfo['scope'];
export type ScopeSelection = Scope | 'all';
export type InstallStatus = InstalledSkillInfo['status'];

export type UnauditedReason =
  | 'untracked'
  | 'non-github'
  | 'private-or-missing'
  | 'visibility-unknown'
  | 'no-audit-data'
  | 'api-error';

export interface Unaudited {
  reason: UnauditedReason;
  detail: string;
}

/** One skill to audit, identified by source + audit slug, with every scope it is installed in. */
export interface AuditTarget {
  /** Installed name (first installation found). */
  name: string;
  /** Every distinct installed name, in the order found. */
  names: string[];
  /** The name to look the skill up by on skills.sh: renamedFrom ?? name. */
  auditSlug: string;
  /** `owner/repo` for GitHub; whatever the lock recorded otherwise; null when untracked. */
  source: string | null;
  sourceType: string | null;
  scopes: Scope[];
  /** The most notable install status across scopes: missing, modified, untracked, tracked. */
  status: InstallStatus;
}

const SCOPE_ORDER: readonly Scope[] = ['global', 'project'];
const STATUS_PRECEDENCE: readonly InstallStatus[] = ['missing', 'modified', 'untracked', 'tracked'];

export async function loadInstalled(
  listSkills: ListSkillsFn,
  scope: ScopeSelection,
  projectDir: string
): Promise<readonly InstalledSkillInfo[]> {
  const result = await listSkills({ cwd: projectDir, scope });
  return result.skills;
}

export function auditSlugOf(skill: InstalledSkillInfo): string {
  return skill.renamedFrom ?? skill.name;
}

/** Merge installations of the same skill (same source and audit slug) across scopes. */
export function groupInstalled(skills: readonly InstalledSkillInfo[]): AuditTarget[] {
  const byKey = new Map<string, AuditTarget>();
  for (const skill of skills) {
    const auditSlug = auditSlugOf(skill);
    const source = skill.source ?? null;
    const sourceType = skill.lock?.sourceType ?? null;
    // Untracked skills have no source to identify them by, so they never merge.
    const key =
      source === null
        ? `untracked\0${skill.scope}\0${skill.path}`
        : `${sourceType ?? ''}\0${source}\0${auditSlug}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.scopes.includes(skill.scope)) existing.scopes.push(skill.scope);
      if (!existing.names.includes(skill.name)) existing.names.push(skill.name);
      existing.scopes.sort((a, b) => SCOPE_ORDER.indexOf(a) - SCOPE_ORDER.indexOf(b));
      if (STATUS_PRECEDENCE.indexOf(skill.status) < STATUS_PRECEDENCE.indexOf(existing.status)) {
        existing.status = skill.status;
      }
      continue;
    }
    byKey.set(key, {
      name: skill.name,
      names: [skill.name],
      auditSlug,
      source,
      sourceType,
      scopes: [skill.scope],
      status: skill.status,
    });
  }
  return [...byKey.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || (a.source ?? '').localeCompare(b.source ?? '')
  );
}

/** Why a target cannot be audited before any network request, or null when it can be. */
export function localUnauditedReason(target: AuditTarget): Unaudited | null {
  if (target.source === null) {
    return { reason: 'untracked', detail: 'not recorded in a skills lock file' };
  }
  if (target.sourceType !== 'github') {
    return { reason: 'non-github', detail: `source type: ${target.sourceType ?? 'unknown'}` };
  }
  return null;
}
