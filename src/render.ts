// Table and JSON output. Labels, colors and the JSON `security` field match the
// skills CLI's `skills add` output (src/security/audit.ts).

import { styleText } from 'node:util';
import type { FailOn } from './assess.ts';
import type { AuditedSkill } from './audit.ts';
import type { ScopeSelection } from './inventory.ts';
import { repoUrl, type PartnerAudit, type SkillAuditData } from './skills-sh.ts';
import { sanitize, stripTerminalEscapes } from './util.ts';

type Format = Parameters<typeof styleText>[0];
export type Style = (format: Format, text: string) => string;

export function makeStyle(color: boolean): Style {
  return color ? (format, text) => styleText(format, text, { validateStream: false }) : (_format, text) => text;
}

export interface Report {
  scope: ScopeSelection;
  /** Absolute project directory, or null when only global skills were listed. */
  projectDir: string | null;
  /** The project scope was listed and has no skills. */
  projectEmpty: boolean;
  failOn: FailOn;
  thresholdReached: boolean;
  skills: AuditedSkill[];
}

// ─── Text ───

export function renderText(report: Report, style: Style): string {
  const lines: string[] = [];
  if (report.projectDir !== null) {
    lines.push(`${style('dim', 'project:')} ${sanitize(report.projectDir)}`);
    if (report.projectEmpty) lines.push(style('dim', 'No project skills in this directory.'));
    lines.push('');
  }

  const audited = report.skills.filter((s) => s.data !== null);
  const unaudited = report.skills.filter((s) => s.data === null);

  if (report.skills.length === 0) {
    lines.push('No installed skills found.');
  } else if (audited.length === 0) {
    lines.push('No skills could be audited.');
  } else {
    lines.push(...renderTable(audited, style));
  }

  const findingLines = renderFindings(audited, style);
  if (findingLines.length > 0) lines.push('', ...findingLines);

  if (unaudited.length > 0) lines.push('', ...renderUnaudited(unaudited, style));

  lines.push('', renderSummary(report, audited.length, unaudited.length, style));
  return `${lines.join('\n')}\n`;
}

export function displayName(skill: AuditedSkill): string {
  let name = skill.names.map(sanitize).join(', ');
  if (skill.names.some((n) => n !== skill.auditSlug)) name += ` (${sanitize(skill.auditSlug)})`;
  if (skill.status === 'missing') name += ' (missing)';
  return name;
}

function renderTable(skills: AuditedSkill[], style: Style): string[] {
  const header = ['Skill', 'Scope', 'Source', 'Gen', 'Socket', 'Snyk', 'Flagged'];
  const rows = skills.map((skill) => {
    const data = skill.data as SkillAuditData;
    return [
      style('cyan', truncate(displayName(skill), 40)),
      skill.scopes.join(', '),
      truncate(sanitize(skill.source ?? ''), 40),
      data.ath ? riskLabel(data.ath.risk, style) : style('dim', '--'),
      data.socket ? socketLabel(data.socket, style) : style('dim', '--'),
      data.snyk ? riskLabel(data.snyk.risk, style) : style('dim', '--'),
      skill.flagged ? style(['yellow', 'bold'], 'yes') : style('dim', 'no'),
    ];
  });
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => visibleLength(row[column] ?? '')))
  );
  const line = (cells: string[]): string =>
    cells.map((cell, column) => (column === cells.length - 1 ? cell : padEnd(cell, (widths[column] ?? 0) + 2))).join('');
  return [line(header.map((title) => style('dim', title))), ...rows.map(line)];
}

function riskLabel(risk: string, style: Style): string {
  switch (risk) {
    case 'critical':
      return style(['red', 'bold'], 'Critical Risk');
    case 'high':
      return style('red', 'High Risk');
    case 'medium':
      return style('yellow', 'Med Risk');
    case 'low':
      return style('green', 'Low Risk');
    case 'safe':
      return style('green', 'Safe');
    default:
      return style('dim', '--');
  }
}

function socketLabel(audit: PartnerAudit, style: Style): string {
  const count = audit.alerts ?? 0;
  return count > 0 ? style('red', `${count} alert${count !== 1 ? 's' : ''}`) : style('green', '0 alerts');
}

function renderFindings(skills: AuditedSkill[], style: Style): string[] {
  const lines: string[] = [];
  for (const skill of skills) {
    for (const finding of skill.findings) {
      const categories = finding.categories.length
        ? ` · ${finding.categories.join(', ').replaceAll('_', ' ')}`
        : '';
      lines.push(
        `${style('cyan', displayName(skill))} ${style('dim', '·')} ${finding.provider} ${style('dim', '·')} ${style(
          'yellow',
          finding.label
        )}${style('dim', categories)}`
      );
      for (const summaryLine of wrapText(finding.summary)) lines.push(`  ${summaryLine}`);
      lines.push(`  ${style('dim', 'Review:')} ${style('dim', finding.reviewUrl)}`);
    }
  }
  return lines.length > 0 ? [style(['yellow', 'bold'], 'Review these findings:'), ...lines] : [];
}

function renderUnaudited(skills: AuditedSkill[], style: Style): string[] {
  const rows = skills.map((skill) => [
    displayName(skill),
    skill.scopes.join(', '),
    skill.unaudited?.reason ?? '',
    sanitize(skill.unaudited?.detail ?? ''),
  ]);
  const widths = [0, 1, 2].map((column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return [
    style('bold', 'Not audited:'),
    ...rows.map((row) =>
      row.map((cell, column) => (column < 3 ? padEnd(cell, (widths[column] ?? 0) + 2) : style('dim', cell))).join('')
    ),
  ];
}

function renderSummary(report: Report, audited: number, unaudited: number, style: Style): string {
  const flagged = report.skills.filter((s) => s.flagged).length;
  const total = report.skills.length;
  const counts = `${total} skill${total === 1 ? '' : 's'}: ${audited} audited, ${flagged} flagged, ${unaudited} not audited.`;
  const threshold =
    report.failOn === 'none'
      ? style('dim', '--fail-on none: threshold disabled.')
      : report.thresholdReached
        ? style(['red', 'bold'], `--fail-on ${report.failOn}: threshold reached.`)
        : style('green', `--fail-on ${report.failOn}: threshold not reached.`);
  return `${counts} ${threshold}`;
}

function wrapText(text: string, width = 88): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of stripTerminalEscapes(text).replace(/\s+/g, ' ').trim().split(' ')) {
    if (!word) continue;
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function truncate(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text;
}

function visibleLength(text: string): number {
  return stripTerminalEscapes(text).length;
}

function padEnd(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - visibleLength(text)));
}

// ─── JSON ───

export interface JsonSecurity {
  gen?: string;
  socket?: string;
  snyk?: string;
  flagged: boolean;
  findings?: Array<{
    provider: string;
    status: string;
    severity: string;
    summary: string;
    categories?: string[];
    reviewUrl: string;
  }>;
  details?: string;
}

/** The skills CLI's `skills add --json` `security` field (buildJsonSecurity). */
export function jsonSecurity(skill: AuditedSkill): JsonSecurity | null {
  const data = skill.data;
  if (!data || Object.keys(data).length === 0 || skill.source === null) return null;
  const socketAlerts = data.socket?.alerts ?? 0;
  const findings = skill.findings;
  return {
    ...(data.ath && { gen: data.ath.risk }),
    ...(data.socket && { socket: `${socketAlerts} alert${socketAlerts !== 1 ? 's' : ''}` }),
    ...(data.snyk && { snyk: data.snyk.risk }),
    flagged: findings.length > 0,
    ...(findings.length > 0 && {
      findings: findings.map((finding) => ({
        provider: finding.provider,
        status: finding.status,
        severity: finding.severity,
        summary: finding.summary,
        ...(finding.categories.length > 0 && { categories: finding.categories }),
        reviewUrl: finding.reviewUrl,
      })),
    }),
    details: repoUrl(skill.source),
  };
}

export function renderJson(report: Report): string {
  const json = {
    projectDir: report.projectDir,
    failOn: report.failOn,
    thresholdReached: report.thresholdReached,
    skills: report.skills.map((skill) => ({
      name: skill.name,
      auditSlug: skill.auditSlug,
      source: skill.source,
      scopes: skill.scopes,
      status: skill.status,
      level: skill.level,
      security: jsonSecurity(skill),
      unaudited: skill.unaudited,
    })),
  };
  return `${JSON.stringify(json, null, 2)}\n`;
}
