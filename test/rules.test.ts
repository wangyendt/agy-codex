import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, block, end, legacySpan, paths, planSetup, planUninstall, rulesStatus, start } from '../src/rules.js';
import { agents as routing } from '../src/templates.js';
import { fixture, put } from './fixture.js';

const read = (file: string) => readFileSync(file, 'utf8');
const previousStart = '<!-- agy-c:start -->';
const previousEnd = '<!-- agy-c:end -->';
const protocolBlock = [start, '# Old delegation protocol', end, ''].join('\n');
const bundled = readFileSync(new URL('../skills/agy-codex/SKILL.md', import.meta.url), 'utf8');

test('always-on routing stays compact and separates execution loops from first-hand decisions', () => {
  const lines = routing.split('\n').length;
  assert.ok(lines >= 22 && lines <= 28, `routing has ${lines} lines`);
  assert.ok(Buffer.byteLength(routing) <= 1600, 'routing exceeds the 1.6 KB budget');
  assert.match(routing, /Offload by category on Turn 1 via `agy-codex run`/);
  assert.match(routing, /ANY `adb`\/device ops.*`ssh`\/`scp`\/`rsync`/);
  assert.match(routing, /ANY source-code\/script edits or build\/package\/test\/debug loop/);
  assert.match(routing, /`run_command` for 1–3 local read-only lookups/);
  assert.match(routing, /`read_file` on core files, key diffs, and metrics tables first-hand/);
  assert.match(routing, /Never use `invoke_subagent\(self\)` or AGY coding subagents/);
  assert.match(routing, /`file:line` pointers[^\n]*\n2\. Read the 2–4 pivotal spots in AGY before deciding/);
  assert.match(routing, /`codex-task image`/);
  assert.match(routing, /`agy-codex doctor` or `agy-codex upgrade` on demand, never at session startup/);
});

test('bundled skill routes operational loops by tier and resumes after first-hand verification', () => {
  assert.match(bundled, /^## Preserve AGY insight while cutting quota burn$/m);
  assert.match(bundled, /Gather \(Codex\)[^\n]*`file:line`[^\n]*\n2\. .*Decide \(AGY\)[^\n]*2–4[^\n]*first-hand/);
  assert.match(bundled, /Resume the Codex thread with only the delta/);
  assert.match(bundled, /^\| \*\*T1 [^\n]*ADB\/device installs[^\n]*--model gpt-6\.2-sol --reasoning medium --fast/m);
  assert.match(bundled, /^\| \*\*T2 [^\n]*log forensics[^\n]*SSH[^\n]*--model gpt-6\.2-sol --reasoning high --fast[^\n]*`--no-fast`[^\n]*background training/m);
  assert.match(bundled, /^\| \*\*T3 [^\n]*Video\/audio\/sensor[^\n]*--model gpt-6\.3-astra --reasoning medium --no-fast[^\n]*`high`/m);
});

test('managed blocks update idempotently and uninstall preserves surrounding CRLF text', (t) => {
  const geminiHome = fixture(t);
  const { agents, protocol, gemini, skill } = paths(geminiHome);
  const before = 'Public note\r\n\r\n';
  const after = '\r\nA separate custom section.\r\n';
  put(agents, before + start + '\r\nstale routing\r\n' + end + '\r\n' + after);
  put(gemini, 'Gemini CLI only\r\n');
  const options = { geminiHome, syncGeminiCli: true };
  assert.equal(apply(planSetup(options), false).files.length, 3);
  assert.equal(apply(planSetup(options), false).files.length, 0);
  const managed = [start, routing.replace(/\n/g, '\r\n'), end, ''].join('\r\n');
  assert.equal(read(agents), before + managed + after);
  assert.equal(read(gemini), 'Gemini CLI only\r\n' + managed);
  assert.match(read(agents), /~\/\.gemini\/config\/skills\/agy-codex\/SKILL\.md/);
  assert.ok(!read(agents).includes('codex-delegation-protocol.md'));
  assert.ok(block(read(agents)));
  assert.equal(existsSync(protocol), false);
  assert.ok(read(skill).startsWith(bundled));
  assert.deepEqual(rulesStatus(geminiHome), {
    agents: { path: agents, status: 'managed' }, skill: { path: skill, status: 'managed' },
  });
  assert.equal(apply(planUninstall(options), false).files.length, 3);
  assert.equal(read(agents), before + after);
  assert.equal(read(gemini), 'Gemini CLI only\r\n');
  assert.equal(existsSync(skill), false);
  assert.equal(existsSync(protocol), false);
  assert.equal(planUninstall(options).changes.length, 0);
});

test('setup removes marked protocols with only whitespace or frontmatter left', (t) => {
  const geminiHome = fixture(t);
  const { protocol } = paths(geminiHome);
  for (const header of ['\n', '\uFEFF---\r\ntrigger: always_on\r\n---\r\n\r\n']) {
    const original = header + protocolBlock + '\n';
    put(protocol, original);
    assert.equal(rulesStatus(geminiHome).protocol?.status, 'managed');
    const preview = apply(planSetup({ geminiHome }), true);
    assert.deepEqual(preview.files.find(({ path }) => path === protocol), { path: protocol, action: 'remove', migrated: true });
    assert.equal(read(protocol), original);
    apply(planSetup({ geminiHome }), false);
    assert.equal(existsSync(protocol), false);
    assert.equal(rulesStatus(geminiHome).protocol, undefined);
  }
});

test('setup and uninstall strip only legacy protocol blocks when custom text remains', (t) => {
  const geminiHome = fixture(t);
  const { protocol } = paths(geminiHome);
  const before = '---\r\ntrigger: always_on\r\n---\r\n\r\nPersonal intro.\r\n';
  const after = '\r\nCustom policy remains.\r\n';
  for (const [plan, markers] of [
    [planSetup, [previousStart, previousEnd]], [planUninstall, [start, end]],
  ] as const) {
    put(protocol, before + [markers[0], 'Old guidance', markers[1], ''].join('\r\n') + after);
    apply(plan({ geminiHome }), false);
    assert.equal(read(protocol), before + after);
    assert.equal(rulesStatus(geminiHome).protocol?.status, 'unmanaged');
  }
});

test('uninstall removes a leftover managed-only legacy rule without prior setup', (t) => {
  const geminiHome = fixture(t);
  const { protocol } = paths(geminiHome);
  put(protocol, '---\ntrigger: model_decision\n---\n\n' + protocolBlock);
  assert.deepEqual(apply(planUninstall({ geminiHome }), false).files, [{ path: protocol, action: 'remove' }]);
  assert.equal(existsSync(protocol), false);
});

test('setup migrates previous AGENTS markers in place without duplicating blocks', (t) => {
  const geminiHome = fixture(t);
  const { agents } = paths(geminiHome);
  const oldBlock = [previousStart, 'Prefer `agy-c run`.', previousEnd, ''].join('\r\n');
  const before = 'Personal note.\r\n';
  const after = '\r\nPersonal policy.\r\n';
  put(agents, before + oldBlock + after);

  const report = apply(planSetup({ geminiHome }), false);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.files.find(({ path }) => path === agents), { path: agents, action: 'write', migrated: true });
  const text = read(agents);
  assert.ok(text.startsWith(before + start + '\r\n'));
  assert.ok(text.endsWith(end + '\r\n' + after));
  assert.equal(text.split(start).length, 2);
  assert.equal(text.split(end).length, 2);
  assert.ok(!text.includes(previousStart) && !text.includes(previousEnd));
  assert.equal(planSetup({ geminiHome }).changes.length, 0);
});

test('keeps unmarked third-party rules and customized legacy-looking AGENTS content', (t) => {
  const geminiHome = fixture(t);
  const p = paths(geminiHome);
  const agents = '# Global Model Routing & Codex Delegation Policy\n\nPersonal policy\n';
  const protocol = '# My manually authored protocol\n\nKeep this\n';
  put(p.agents, agents);
  put(p.protocol, protocol);
  assert.equal(apply(planSetup({ geminiHome }), false).warnings.length, 2);
  assert.equal(rulesStatus(geminiHome).protocol?.status, 'unmanaged');
  assert.deepEqual(apply(planUninstall({ geminiHome }), false).files, [{ path: p.skill, action: 'remove' }]);
  assert.equal(read(p.agents), agents);
  assert.equal(read(p.protocol), protocol);
});

test('legacy migration is bounded to one exact normalized fingerprint', () => {
  const text = 'prefix\r\n# Sample heading\r\n\r\nBody\r\n\r\nsuffix\r\n';
  const signature = { heading: '# Sample heading', lines: 3, digest: createHash('sha256').update('# Sample heading\n\nBody').digest('hex') };
  const match = legacySpan(text, signature);
  assert.ok(match);
  assert.equal(text.slice(match.from, match.to), '# Sample heading\r\n\r\nBody\r\n');
  assert.equal(legacySpan(text.replace('Body', 'User changed this'), signature), undefined);
  assert.equal(legacySpan(text + text, signature), undefined);
});

test('refuses malformed or duplicate marker pairs instead of overwriting', (t) => {
  const geminiHome = fixture(t);
  const p = paths(geminiHome);
  put(p.agents, 'My note\n' + end + '\n');
  assert.throws(() => planSetup({ geminiHome }), /expected one ordered pair/);
  assert.throws(() => planUninstall({ geminiHome }), /expected one ordered pair/);
  assert.equal(rulesStatus(geminiHome).agents.status, 'invalid');
  assert.throws(() => block([start, end, start, end].join('\n')), /Invalid/);
  assert.throws(() => block([previousStart, end].join('\n')), /Invalid/);
  assert.throws(() => block([previousStart, previousEnd, start, end].join('\n')), /Invalid/);
  assert.equal(existsSync(p.protocol), false);
});

test('managed files are never written through symlinks', { skip: process.platform === 'win32' }, (t) => {
  const geminiHome = fixture(t);
  const path = paths(geminiHome).agents;
  put(path, '');
  const other = put(join(geminiHome, 'external.txt'), 'untouched');
  const target = join(geminiHome, 'GEMINI.md');
  symlinkSync(other, target);
  assert.throws(() => planSetup({ geminiHome, syncGeminiCli: true }), /Not a regular file/);
  assert.equal(read(other), 'untouched');
});

test('only the optional CodexTask skill can be skipped; uninstall never removes it', (t) => {
  const geminiHome = fixture(t);
  const { skill, taskSkill } = paths(geminiHome);
  const source = put(join(geminiHome, 'package', 'SKILL.md'), '# New skill\n');
  put(taskSkill, '# Old skill\n');
  const plan = planSetup({ geminiHome }, source);
  assert.ok(apply(plan, true).files.some(({ path }) => path === taskSkill));
  assert.equal(existsSync(skill), false);
  assert.equal(read(taskSkill), '# Old skill\n');
  apply(planSetup({ geminiHome, syncSkill: false }, source), false);
  assert.ok(read(skill).startsWith(bundled));
  assert.equal(read(taskSkill), '# Old skill\n');
  apply(planSetup({ geminiHome }, source), false);
  assert.equal(read(taskSkill), '# New skill\n');
  assert.equal(planSetup({ geminiHome }, source).changes.length, 0);
  apply(planUninstall({ geminiHome }), false);
  assert.equal(existsSync(skill), false);
  assert.equal(read(taskSkill), '# New skill\n');
});

test('preserves edited managed and unmarked companion skills through setup and uninstall', (t) => {
  const geminiHome = fixture(t);
  const { skill } = paths(geminiHome);
  apply(planSetup({ geminiHome }), false);
  const installed = read(skill);
  for (const [content, status] of [
    [installed + '\nMy notes\n', 'modified'],
    [installed.replace('workspace thread', 'personal thread'), 'modified'],
    ['# A manually installed skill\n', 'unmanaged'],
  ] as const) {
    put(skill, content);
    assert.equal(rulesStatus(geminiHome).skill.status, status);
    assert.match(apply(planSetup({ geminiHome }), false).warnings[0] ?? '', /customized or unmanaged skill/);
    assert.match(apply(planUninstall({ geminiHome }), false).warnings[0] ?? '', /customized or unmanaged skill/);
    assert.equal(read(skill), content);
  }
});

test('upgrades or removes intact companion skills from older releases', (t) => {
  const geminiHome = fixture(t);
  const { skill } = paths(geminiHome);
  const old = '# An earlier bundled skill\n';
  const checksum = createHash('sha256').update(old).digest('hex');
  const rendered = old + '<!-- agy-codex:sha256:' + checksum + ' -->\n';
  put(skill, rendered);
  assert.equal(rulesStatus(geminiHome).skill.status, 'outdated');
  apply(planSetup({ geminiHome }), false);
  assert.equal(rulesStatus(geminiHome).skill.status, 'managed');
  assert.ok(read(skill).startsWith(bundled));
  put(skill, rendered);
  apply(planUninstall({ geminiHome }), false);
  assert.equal(existsSync(skill), false);
});
