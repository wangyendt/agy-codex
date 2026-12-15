import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { guard } from '../src/guard.js';
import { fixture, put } from './fixture.js';

const allowed = { decision: 'allow' };
const payload = (name: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ conversationId: 'conv', lastUserInput: 'first turn', toolCall: { name, args }, ...extra });

function local(t: TestContext) {
  const root = fixture(t);
  const statePath = join(root, 'guard.json');
  const options = { statePath, env: {}, hasCodex: () => true };
  const evaluate = (input: string) => guard(input, options);
  const command = (CommandLine: string, extra?: Record<string, unknown>) =>
    evaluate(payload('run_command', { CommandLine }, extra));
  return { root, statePath, options, command, evaluate };
}

test('device, remote, package, build and test commands are denied immediately', async (t) => {
  const { command, statePath } = local(t);
  for (const line of [
    'adb pull /sdcard/example', 'fastboot devices', './gradlew assemble', 'xcodebuild -list',
    'ssh L20', 'scp file L20:/tmp', 'rsync -n ./ L20:/tmp', 'sftp L20',
    'npm --prefix ./client install', 'pnpm i', 'npm ci', 'yarn test', 'bun run build', 'npm build',
    'pytest -q', 'unittest', 'python3 -m unittest', 'cargo +stable test', 'cargo build', 'cargo run',
    'cmake --build .', 'make', 'ninja', 'gradle tasks', 'mvn test', 'pip install numpy', 'python -m pip install numpy',
    'torchrun train.py', 'env -u OTHER FLAG=1 /usr/bin/ssh L20', '"C:\\Program Files\\sdk\\adb.exe" devices',
    'git status && adb devices', 'true; ssh L20', 'bash -lc "npm test"', 'powershell -Command "npm.cmd test"',
  ]) {
    const verdict = await command(line);
    assert.equal(verdict.decision, 'deny', line);
    assert.match(verdict.decision === 'deny' ? verdict.reason : '', /Turn-1.*agy-codex run/);
  }
  assert.equal(existsSync(statePath), false, 'category denials must not consume the lookup budget');
});

test('recognizes delegation despite quoted prompts, env assignments, and Windows paths', async (t) => {
  const { command, statePath } = local(t);
  for (const line of [
    'agy-codex run "check adb; ssh and npm test"',
    'FOO="contains spaces" "/opt/With Space/agy-codex" run "adb and ssh"',
    'env CI=1 command /usr/bin/codex --model test -c model=test exec "adb && ssh"',
    "/usr/local/bin/codex-task text 'adb and ssh'",
    '& "C:\\Program Files\\Bins\\agy-codex.cmd" run "adb; ssh"',
    '$env:FOO = "adb"; & "C:\\Program Files\\codex.exe" exec "ssh"',
    'bash -lc \'agy-codex run "adb and ssh"\'',
  ]) {
    assert.deepEqual(await command(line), allowed, line);
  }
  assert.equal(existsSync(statePath), false, 'delegation must not consume the lookup budget');
});

test('command arguments, strings, comments and read-only subcommands are not category denials', async (t) => {
  const { command } = local(t);
  for (const [id, line] of [
    'echo "adb; ssh | npm test"', "printf '%s' 'codex exec; ssh L20'", 'ls # ssh L20; adb',
    'git log --grep=adb', 'command -v ssh', 'command -p -V adb', 'npm view build', 'npm config get install', 'pip list', 'cargo check',
  ].entries()) {
    assert.deepEqual(await command(line, { conversationId: String(id) }), allowed, line);
  }
  // Quoted or commented delegation does not hide a real command in a subsequent segment.
  assert.equal((await command('echo "agy-codex run"; # codex exec\nadb devices')).decision, 'deny');
});

test('counts three local commands, then denies until the user input or conversation changes', async (t) => {
  const { command, evaluate, statePath } = local(t);
  assert.deepEqual(await command('git status'), allowed);
  assert.deepEqual(await command('ls'), allowed);
  assert.deepEqual(await evaluate(payload('run_command', { commandLine: 'git diff --stat' })), allowed);
  for (let i = 0; i < 2; i++) {
    const verdict = await command('pwd');
    assert.equal(verdict.decision, 'deny');
    assert.match(verdict.decision === 'deny' ? verdict.reason : '', /agy-codex run.*pointer-backed evidence brief\.$/);
  }
  assert.deepEqual(await command('agy-codex run "adb and ssh"'), allowed);
  assert.deepEqual(await command('ls', { lastUserInput: 'new turn' }), allowed);
  assert.deepEqual(await command('ls', { conversationId: 'other' }), allowed);
  assert.equal((await command('ls')).decision, 'deny');
  assert.doesNotMatch(readFileSync(statePath, 'utf8'), /first turn|new turn|conversationId/);
});

test('prunes turns after 24 hours and serializes overlapping counter updates', async (t) => {
  const { options, statePath } = local(t);
  const input = payload('run_command', { CommandLine: 'ls' });
  const before = await Promise.all(Array.from({ length: 4 }, () => guard(input, { ...options, now: 100 })));
  assert.equal(before.filter(({ decision }) => decision === 'allow').length, 3);
  const next = { ...options, now: 100 + 24 * 60 * 60 * 1000 + 1 };
  assert.deepEqual(await guard(payload('run_command', { CommandLine: 'ls' }, { lastUserInput: 'next' }), next), allowed);
  assert.equal(Object.keys(JSON.parse(readFileSync(statePath, 'utf8'))).length, 1);
  assert.deepEqual(await guard(input, next), allowed);
});

test('allows docs, artifact writes, config/brain edits and all reads; denies other code edits', async (t) => {
  const { evaluate, statePath } = local(t);
  const extra = { artifactDirectoryPath: '/work/artifacts', cwd: '/work' };
  for (const path of [
    '/work/README.md', 'plan.drawio', 'docs/NOTE.MDX', '/work/artifacts/tool.py', 'artifacts/chart.ts',
    '/home/a/.gemini/antigravity/brain/brief.ts', '/home/a/.gemini/config/test.py', '/work/data.csv',
  ]) {
    assert.deepEqual(await evaluate(payload('write_file', { Path: path }, extra)), allowed, path);
  }
  for (const path of ['src/task.py', '/work/app.ts', '/work/artifacts2/tool.py', '/work/artifacts/../tool.py',
    '/home/a/.gemini/config-backup/tool.py', '/work/.gemini/config/../../tool.py', 'build.gradle', 'script.PS1']) {
    const verdict = await evaluate(payload('edit_file', { path }, extra));
    assert.equal(verdict.decision, 'deny', path);
    assert.match(verdict.decision === 'deny' ? verdict.reason : '', /agy-codex run/);
  }
  assert.deepEqual(await evaluate(payload('write_file', { Path: 'C:\\Work\\Scratch\\test.ts' }, {
    artifactDirectoryPath: 'c:\\work\\scratch',
  })), allowed);
  assert.equal((await evaluate(payload('write_file', { Path: 'C:\\Work\\Scratch\\..\\test.ts' }, {
    artifactDirectoryPath: 'c:\\work\\scratch',
  }))).decision, 'deny');
  assert.deepEqual(await evaluate(payload('read_file', { Path: 'src/task.py' })), allowed);
  assert.equal(existsSync(statePath), false);
});

test('fails open with no Codex, invalid input, bypass, or unusable state', async (t) => {
  const { options, root, evaluate } = local(t);
  const operational = payload('run_command', { commandLine: 'adb devices' });
  assert.deepEqual(await guard(operational, { ...options, hasCodex: () => false }), allowed);
  let lookedUp = false;
  assert.deepEqual(await guard(operational, { ...options, env: { AGY_CODEX_BYPASS_GUARD: '1' },
    hasCodex: () => { lookedUp = true; return true; } }), allowed);
  assert.equal(lookedUp, false, 'bypass must not look up Codex');
  for (const malformed of ['', '{broken', 'null', '[]', '{}', '{"toolCall":{"name":"run_command","args":[]}}']) {
    assert.deepEqual(await evaluate(malformed), allowed);
  }
  assert.deepEqual(await guard(payload('run_command', { CommandLine: 'ls' }), {
    ...options, statePath: put(join(root, 'broken.json'), '['),
  }), allowed);
});

test('Codex presence scan accepts an executable file on PATH without running it', async (t) => {
  const root = fixture(t);
  put(join(root, process.platform === 'win32' ? 'codex.cmd' : 'codex'), 'not a runnable program', 0o700);
  const verdict = await guard(payload('run_command', { CommandLine: 'adb devices' }), { env: { PATH: root } });
  assert.equal(verdict.decision, 'deny');
});
