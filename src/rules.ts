import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { managedFile, readOptional, writeAtomic } from './fs.js';
import { agents } from './templates.js';

export const start = '<!-- agy-codex:start -->';
export const end = '<!-- agy-codex:end -->';

export interface RuleOptions {
  geminiHome: string;
  syncGeminiCli?: boolean;
  syncSkill?: boolean;
}
interface Span { from: number; to: number }
interface Change { path: string; action: 'write' | 'remove'; text?: string; mode?: number; migrated?: boolean }
export interface RulePlan { changes: Change[]; warnings: string[] }

export function block(text: string): (Span & { legacyMarkers: boolean }) | undefined {
  // Recognize the previous package's markers so setup replaces the block in place.
  const markers = [...text.matchAll(/^[ \t]*<!--[ \t]*(agy-codex|agy-c):(start|end)[ \t]*-->[ \t]*(?:\r?\n|$)/gm)];
  if (!markers.length) return undefined;
  const [first, last] = markers;
  if (markers.length !== 2 || first?.[2] !== 'start' || last?.[2] !== 'end' || first[1] !== last[1]) {
    throw new Error('Invalid agy-codex markers (expected one ordered pair).');
  }
  return { from: first.index, to: last.index + last[0].length, legacyMarkers: first[1] === 'agy-c' };
}

const normalize = (value: string) => value.replace(/\r\n/g, '\n');
const digest = (value: string) => createHash('sha256').update(normalize(value).trimEnd()).digest('hex');
const headerPattern = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/m;
const skillFooter = /^<!-- agy-codex:sha256:([a-f0-9]{64}) -->$/m;
const bundledSkill = new URL('../skills/agy-codex/SKILL.md', import.meta.url);
const skillDigest = (text: string) => createHash('sha256').update(text).digest('hex');

function renderSkill() {
  const body = readFileSync(bundledSkill, 'utf8').trimEnd() + '\n';
  return body + '<!-- agy-codex:sha256:' + skillDigest(body) + ' -->\n';
}

function skillOwnership(text: string) {
  // Only remove or refresh a byte-for-byte copy written by setup. The embedded
  // checksum lets a newer release recognize untouched files from older releases.
  const footer = skillFooter.exec(text);
  if (!footer) return 'unmanaged';
  return footer.index + footer[0].length === text.length - 1 && text.endsWith('\n')
    && footer[1] === skillDigest(text.slice(0, footer.index)) ? 'managed' : 'modified';
}

// Match only byte-equivalent legacy sections (ignoring line endings/trailing whitespace).
// This is intentionally not a broad heading-based deletion; a customized rule stays user-owned.
export const legacy = {
  agents: { heading: '# Global Model Routing & Codex Delegation Policy', lines: 35, digest: '30521a78f04ae93aeb11dcb379df0eefce521ec994f1e1b4e98d1b346ec590a9' },
} as const;

export function legacySpan(text: string, signature: { heading: string; lines: number; digest: string }): Span | undefined {
  const lines = [...text.matchAll(/^[^\r\n]*(?:\r?\n|(?![\s\S]))/gm)];
  const candidates: Span[] = [];
  for (const [index, line] of lines.entries()) {
    if (line[0].trimEnd() !== signature.heading) continue;
    const last = lines[index + signature.lines - 1];
    if (!last) continue;
    const to = last.index + last[0].length;
    if (digest(text.slice(line.index, to)) === signature.digest) candidates.push({ from: line.index, to });
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

function stripBlock(text: string, span: Span) {
  return text.slice(0, span.from) + text.slice(span.to);
}

function wrap(text: string, body: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return [start, body.replace(/\n/g, eol), end, ''].join(eol);
}

function readRule(path: string) {
  try {
    const file = managedFile(path);
    return { file, range: file && block(file.text) };
  } catch (error) {
    throw new Error(path + ': ' + (error as Error).message);
  }
}

function installRouting(path: string, plan: RulePlan) {
  const { file, range } = readRule(path);
  const text = file?.text ?? '';
  const rendered = wrap(text, agents);
  let next: string;
  let migrated = false;
  if (range) {
    next = text.slice(0, range.from) + rendered + text.slice(range.to);
    migrated = range.legacyMarkers;
  } else {
    const legacyRange = legacySpan(text, legacy.agents);
    if (legacyRange) {
      next = text.slice(0, legacyRange.from) + rendered + text.slice(legacyRange.to);
      migrated = true;
    } else if (text.split(/\r?\n/).some((line) => line.trim() === legacy.agents.heading)) {
      plan.warnings.push('Kept customized legacy policy: ' + path + '. Move its routing section aside before setup to avoid duplicates.');
      return;
    } else {
      next = text + (text && !text.endsWith('\n') ? (text.includes('\r\n') ? '\r\n' : '\n') : '') + rendered;
    }
  }
  if (text !== next) plan.changes.push({ path, action: 'write', text: next, mode: file?.mode ?? 0o600, migrated });
}

function removeRouting(path: string, plan: RulePlan) {
  const { file, range } = readRule(path);
  if (file && range) plan.changes.push({ path, action: 'write', text: stripBlock(file.text, range), mode: file.mode });
}

function cleanLegacyProtocol(path: string, plan: RulePlan, migrating: boolean) {
  const { file, range } = readRule(path);
  if (!file) return;
  if (!range) {
    if (migrating) plan.warnings.push('Kept unmarked legacy rule: ' + path);
    return;
  }
  const text = stripBlock(file.text, range);
  const remaining = text.trim();
  const header = headerPattern.exec(remaining);
  if (!remaining || header?.[0] === remaining) {
    plan.changes.push({ path, action: 'remove', migrated: migrating });
  } else {
    plan.changes.push({ path, action: 'write', text, mode: file.mode, migrated: migrating });
  }
}

export function paths(home: string) {
  return {
    agents: join(home, 'config', 'AGENTS.md'),
    protocol: join(home, 'config', 'rules', 'codex-delegation-protocol.md'),
    gemini: join(home, 'GEMINI.md'),
    skill: join(home, 'config', 'skills', 'agy-codex', 'SKILL.md'),
    taskSkill: join(home, 'config', 'skills', 'codex-task', 'SKILL.md'),
  };
}

export function planSetup(options: RuleOptions, taskSkillPath?: string): RulePlan {
  const files = paths(options.geminiHome);
  const plan: RulePlan = { changes: [], warnings: [] };
  installRouting(files.agents, plan);
  if (options.syncGeminiCli) installRouting(files.gemini, plan);
  cleanLegacyProtocol(files.protocol, plan, true);
  const skill = managedFile(files.skill);
  if (skill && skillOwnership(skill.text) !== 'managed') {
    plan.warnings.push('Kept a customized or unmanaged skill: ' + files.skill + '. Move it aside to install the bundled version.');
  } else {
    const text = renderSkill();
    if (skill?.text !== text) plan.changes.push({ path: files.skill, action: 'write', text, mode: skill?.mode ?? 0o600 });
  }
  if (options.syncSkill !== false && taskSkillPath) {
    const incoming = readOptional(taskSkillPath);
    if (incoming !== undefined) {
      const file = managedFile(files.taskSkill);
      if (normalize(file?.text ?? '') !== normalize(incoming)) {
        plan.changes.push({ path: files.taskSkill, action: 'write', text: incoming, mode: file?.mode ?? 0o600 });
      }
    }
  }
  return plan;
}

export function planUninstall(options: RuleOptions): RulePlan {
  const plan: RulePlan = { changes: [], warnings: [] };
  const files = paths(options.geminiHome);
  removeRouting(files.agents, plan);
  if (options.syncGeminiCli) removeRouting(files.gemini, plan);
  cleanLegacyProtocol(files.protocol, plan, false);
  const skill = managedFile(files.skill);
  if (skill && skillOwnership(skill.text) === 'managed') {
    plan.changes.push({ path: files.skill, action: 'remove' });
  } else if (skill) {
    plan.warnings.push('Kept a customized or unmanaged skill: ' + files.skill);
  }
  return plan;
}

export function apply(plan: RulePlan, dryRun: boolean) {
  if (!dryRun) {
    for (const change of plan.changes) {
      if (change.action === 'remove') rmSync(change.path);
      else writeAtomic(change.path, change.text!, change.mode);
    }
  }
  return {
    files: plan.changes.map(({ path, action, migrated }) => ({ path, action, ...(migrated && { migrated }) })),
    warnings: plan.warnings,
  };
}

export function rulesStatus(home: string) {
  const byMarkers = (text: string) => block(text) ? 'managed' : 'unmanaged';
  const result = (path: string, inspect: (text: string) => string) => {
    try {
      const file = managedFile(path);
      return { path, status: file ? inspect(file.text) : 'missing' };
    } catch {
      return { path, status: 'invalid' };
    }
  };
  const files = paths(home);
  const protocol = result(files.protocol, byMarkers);
  return {
    agents: result(files.agents, byMarkers),
    skill: result(files.skill, (text) => {
      const status = skillOwnership(text);
      return status === 'managed' && text !== renderSkill() ? 'outdated' : status;
    }),
    ...(protocol.status === 'missing' ? {} : { protocol }),
  };
}
