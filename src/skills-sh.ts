// The only module that talks to skills.sh. Endpoints, response shapes and the
// detail merge mirror vercel-labs/skills src/security/audit.ts (commit 48b26c6).
// These endpoints are undocumented: check that file when anything here breaks.

import { describeError, mapConcurrent } from './util.ts';

export const BATCH_URL = 'https://www.skills.sh/tele/audit';
export const DETAIL_URL = 'https://skills.sh/api/v1/skills/audit';
const SITE_URL = 'https://skills.sh';

export const PROVIDERS = [
  { key: 'ath', shortLabel: 'Gen', label: 'Gen Agent Trust Hub', slug: 'agent-trust-hub' },
  { key: 'socket', shortLabel: 'Socket', label: 'Socket', slug: 'socket' },
  { key: 'snyk', shortLabel: 'Snyk', label: 'Snyk', slug: 'snyk' },
] as const;

export type Provider = (typeof PROVIDERS)[number];
export type ProviderKey = Provider['key'];

export const RISKS = ['safe', 'low', 'medium', 'high', 'critical', 'unknown'] as const;
export type Risk = (typeof RISKS)[number];

/** One provider's result for one skill: batch fields, plus detail fields once merged. */
export interface PartnerAudit {
  risk: Risk;
  alerts?: number;
  score?: number;
  analyzedAt?: string;
  provider?: string;
  status?: string;
  summary?: string;
  riskLevel?: string;
  categories?: string[];
}

export type SkillAuditData = Partial<Record<ProviderKey, PartnerAudit>>;

/** Audit data for each requested slug; a slug skills.sh has no record of maps to `{}`. */
export type RepoAudits = Record<string, SkillAuditData>;

export type RepoAuditResult = { ok: true; audits: RepoAudits } | { ok: false; error: string };

export interface FetchOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  /** Which skills to enrich with the detail API; omit to skip detail requests. */
  needsDetails?: (data: SkillAuditData) => boolean;
  concurrency?: number;
}

/**
 * Fetch the audit summary for `slugs` of the public GitHub repo `source` in one
 * batch request, then enrich the skills `needsDetails` selects with the detail
 * API. A failed detail request keeps the batch data, as the CLI does.
 */
export async function fetchRepoAudits(
  source: string,
  slugs: readonly string[],
  options: FetchOptions
): Promise<RepoAuditResult> {
  const unique = [...new Set(slugs)];
  if (unique.length === 0) return { ok: true, audits: {} };

  const params = new URLSearchParams({ source, skills: unique.join(',') });
  let body: unknown;
  try {
    const response = await options.fetch(`${BATCH_URL}?${params.toString()}`, {
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    body = await response.json();
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
  if (!isObject(body)) return { ok: false, error: 'unexpected response' };

  const audits: RepoAudits = {};
  for (const slug of unique) audits[slug] = normalizeSkillData(body[slug]);

  const { needsDetails } = options;
  if (needsDetails) {
    const detailSlugs = unique.filter((slug) => needsDetails(audits[slug] ?? {}));
    await mapConcurrent(
      detailSlugs,
      async (slug) => {
        const details = await fetchDetails(source, slug, options);
        if (details) mergeDetails(audits[slug] ?? {}, details);
      },
      options.concurrency
    );
  }

  return { ok: true, audits };
}

interface AuditDetail {
  slug: string;
  provider?: string;
  status?: string;
  summary?: string;
  riskLevel?: string;
  categories?: string[];
}

async function fetchDetails(
  source: string,
  slug: string,
  options: FetchOptions
): Promise<AuditDetail[] | null> {
  try {
    const response = await options.fetch(
      `${DETAIL_URL}/${encodeURIComponent(source)}/${encodeURIComponent(slug)}`,
      { signal: AbortSignal.timeout(options.timeoutMs) }
    );
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!isObject(body) || !Array.isArray(body.audits)) return null;
    return body.audits.filter(isObject).map((item) => ({
      slug: stringOr(item.slug) ?? '',
      provider: stringOr(item.provider),
      status: stringOr(item.status),
      summary: stringOr(item.summary),
      riskLevel: stringOr(item.riskLevel),
      categories: Array.isArray(item.categories)
        ? item.categories.filter((c): c is string => typeof c === 'string')
        : undefined,
    }));
  } catch {
    return null;
  }
}

/** Copy each known provider's detail fields onto its batch entry; unknown providers are ignored. */
function mergeDetails(data: SkillAuditData, details: AuditDetail[]): void {
  for (const { slug, provider, status, summary, riskLevel, categories } of details) {
    const key = PROVIDERS.find((p) => p.slug === slug)?.key;
    const audit = key && data[key];
    if (audit) Object.assign(audit, { provider, status, summary, riskLevel, categories });
  }
}

function normalizeSkillData(value: unknown): SkillAuditData {
  const data: SkillAuditData = {};
  if (!isObject(value)) return data;
  for (const { key } of PROVIDERS) {
    const raw = value[key];
    if (!isObject(raw)) continue;
    const audit: PartnerAudit = {
      risk: (RISKS as readonly string[]).includes(raw.risk as string) ? (raw.risk as Risk) : 'unknown',
    };
    if (typeof raw.alerts === 'number') audit.alerts = raw.alerts;
    if (typeof raw.score === 'number') audit.score = raw.score;
    if (typeof raw.analyzedAt === 'string') audit.analyzedAt = raw.analyzedAt;
    data[key] = audit;
  }
  return data;
}

function encodeSourcePath(source: string): string {
  return source.split('/').map(encodeURIComponent).join('/');
}

/** The skills.sh page of a repo, e.g. https://skills.sh/owner/repo */
export function repoUrl(source: string): string {
  return `${SITE_URL}/${encodeSourcePath(source)}`;
}

/** The skills.sh page of a skill. */
export function skillUrl(source: string, slug: string): string {
  return `${repoUrl(source)}/${encodeURIComponent(slug)}`;
}

/** The skills.sh page of one provider's audit of a skill. */
export function providerReviewUrl(source: string, slug: string, provider: Provider): string {
  return `${skillUrl(source, slug)}/security/${encodeURIComponent(provider.slug)}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
