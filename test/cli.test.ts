import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { manifest } from '../src/package.js';
import { command } from '../src/process.js';
import { end, paths, start } from '../src/rules.js';
import type { RunReport } from '../src/run.js';
import { codexArgs, configuredMcpServers, readConfiguredMcpServers } from '../src/run.js';
import { fixture, put } from './fixture.js';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const mock = fileURLToPath(new URL('./fixtures/mock-codex.mjs', import.meta.url));

function invoke(args: string[], input = '', env = process.env) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], { encoding: 'utf8', input, env, timeout: 30000 });
  if (result.error) throw result.error;
  return result;
}

test('CLI setup and uninstall round-trip managed blocks; offline doctor emits clean JSON', (t) => {
  const root = fixture(t);
  const home = join(root, 'gemini');
  const p = paths(home);
  put(p.agents, 'My personal note\n');
  put(p.protocol, '---\ntrigger: model_decision\n---\n\n' + start + '\nOld protocol\n' + end + '\n');
  const before = invoke(['doctor', '--offline', '--gemini-home', home, '--codex-home', root]);
  assert.equal(before.status, 0, before.stderr);
  assert.match(before.stdout, /Legacy rule: managed .*codex-delegation-protocol\.md/);
  assert.match(before.stdout, /Hook: missing — .*hooks\.json \(agy-codex-guard\)/);
  assert.match(before.stdout, /Run agy-codex setup to migrate the legacy protocol/);

  const setup = invoke(['setup', '--gemini-home', home, '--sync-gemini-cli', '--no-install-deps', '--no-sync-skill', '--json']);
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(JSON.parse(setup.stdout).files.length, 5);
  assert.equal(readFileSync(p.agents, 'utf8').split(start).length, 2);
  assert.equal(existsSync(p.gemini), true);
  assert.equal(existsSync(p.protocol), false);
  assert.equal(existsSync(p.taskSkill), false);

  const local = join(root, 'codex');
  put(join(local, 'auth.json'), '{"OPENAI_API_KEY":"super-secret"}');
  const doctor = invoke(['doctor', '--offline', '--json', '--gemini-home', home, '--codex-home', local], '',
    { ...process.env, NO_COLOR: undefined, FORCE_COLOR: '1' });
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.ok(!doctor.stdout.includes('\x1b') && !doctor.stderr.includes('\x1b'));
  assert.ok(!doctor.stdout.includes('super-secret'));
  const health = JSON.parse(doctor.stdout);
  assert.equal(health.offline, true);
  assert.equal(health.rules.agents.status, 'managed');
  assert.deepEqual(health.rules.skill, { path: p.skill, status: 'managed' });
  assert.equal(health.rules.protocol, undefined);
  assert.equal(health.hook.status, 'managed');
  assert.equal(health.auth.status, 'api-key');

  const uninstall = invoke(['uninstall', '--gemini-home', home, '--sync-gemini-cli', '--json']);
  assert.equal(uninstall.status, 0, uninstall.stderr);
  assert.equal(readFileSync(p.agents, 'utf8'), 'My personal note\n');
  assert.equal(existsSync(p.protocol), false);
  assert.equal(existsSync(p.skill), false);
  assert.equal(existsSync(health.hook.path), false);
});

test('CLI honors --no-hook on setup and fails open on malformed guard stdin', (t) => {
  const home = fixture(t);
  const setup = invoke(['setup', '--gemini-home', home, '--no-install-deps', '--no-sync-skill', '--no-hook', '--json']);
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(existsSync(join(home, 'config', 'hooks.json')), false);
  const decision = invoke(['guard'], '{broken');
  assert.equal(decision.status, 0, decision.stderr);
  assert.equal(decision.stderr, '');
  assert.deepEqual(JSON.parse(decision.stdout), { decision: 'allow' });
});

test('piped doctor is plain by default, honors FORCE_COLOR, and lets NO_COLOR opt out', (t) => {
  const home = fixture(t);
  const args = ['doctor', '--offline', '--gemini-home', home, '--codex-home', home];
  const env = { ...process.env, FORCE_COLOR: undefined, NO_COLOR: undefined };
  const plain = invoke(args, '', env);
  assert.equal(plain.status, 0, plain.stderr);
  assert.ok(!plain.stdout.includes('\x1b'));
  assert.match(plain.stdout, /Skill: missing .*agy-codex[/\\]SKILL\.md/);
  assert.doesNotMatch(plain.stdout, /Legacy rule:|codex-delegation-protocol\.md/);
  const colored = invoke(args, '', { ...env, FORCE_COLOR: '1' });
  assert.equal(colored.status, 0, colored.stderr);
  assert.ok(colored.stdout.startsWith('\x1b[1mComponent\x1b[0m'));
  const disabled = invoke(args, '', { ...env, FORCE_COLOR: '1', NO_COLOR: '1' });
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(disabled.stdout, plain.stdout);
});

test('upgrade lists verified current packages in human output and keeps JSON clean', (t) => {
  const root = fixture(t);
  const npm = put(join(root, 'npm-cli.js'), `
    if (process.argv[2] !== 'view') throw new Error('Unexpected npm command');
    if (process.argv[3] === 'agy-codex@latest') console.log(JSON.stringify(${JSON.stringify(manifest.version)}));
    else {
      console.log('{"error":{"code":"E404"}}');
      process.exitCode = 1;
    }
  `, 0o755);
  const args = ['upgrade', '--only', 'agy-codex', '--no-rules', '--gemini-home', root];
  const env = { ...process.env, npm_execpath: npm, FORCE_COLOR: '1' };
  const message = `All checked npm packages are up to date (agy-codex ${manifest.version}).`;
  const human = invoke(args, '', env);
  assert.equal(human.status, 0, human.stderr);
  assert.ok(human.stdout.split('\n').includes(message));

  const json = invoke([...args, '--json'], '', env);
  assert.equal(json.status, 0, json.stderr);
  assert.ok(!json.stdout.includes('\x1b'));
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.commands, []);
  assert.ok(report.observations.includes(message));

  const unpublished = invoke([...args, '--only', 'agy-codex,codex-task'], '', env);
  assert.equal(unpublished.status, 0, unpublished.stderr);
  assert.match(unpublished.stdout, /codex-task is not published/);
  assert.doesNotMatch(unpublished.stdout, /All checked npm packages are up to date/);
});

test('CLI --no-install-deps overrides both opt-in aliases regardless of order', (t) => {
  const root = fixture(t);
  const npm = put(join(root, 'npm-cli.js'), 'throw new Error("must not run npm")');
  const env: NodeJS.ProcessEnv = { ...process.env, npm_execpath: npm };
  for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH') delete env[name];
  // Windows may inherit PATH when it is omitted; use an explicit empty search directory.
  env.PATH = root;
  const setup = invoke(['setup', '--gemini-home', root, '--no-install-deps', '--yes', '--install-deps', '--json'], '', env);
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  assert.equal(JSON.parse(setup.stdout).commands[0].status, 'skipped');
});

test('run combines brief, arbitrary prompt and stdin; saves final message, raw stream, and workspace thread', (t) => {
  const root = fixture(t);
  const state = join(root, 'state', 'workspace threads.json');
  const output = join(root, 'output', 'final.md');
  const events = join(root, 'output', 'events.jsonl');
  const brief = put(join(root, 'brief notes.md'), 'Task handoff 中文\n');
  const image = put(join(root, 'a & b.png'), '');
  let bin = mock;
  if (process.platform === 'win32') {
    put(join(root, 'node_modules', 'mock-codex', 'bin.mjs'), readFileSync(mock, 'utf8'));
    bin = put(join(root, 'codex mock.cmd'), '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\mock-codex\\bin.mjs" %*\r\n');
  }
  const initial = invoke(['run', '-C', root, '--codex-bin', bin, '--thread-state', state, '-f', brief,
    '-i', image, '-i', image, '--model', 'model with spaces', '--reasoning', 'high', '--thread-source', 'workspace',
    '-o', output, '--events-log', events, '--json', '--', '- review "quoted"; $HOME & %USERPROFILE% !'], 'stdin content\n');
  assert.equal(initial.status, 0, initial.stderr);
  const result = JSON.parse(initial.stdout) as RunReport;
  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.equal(result.threadId, 'thread-mock');
  assert.equal(result.resumed, false);
  assert.equal(result.codexVersion, '0.172.0');
  assert.equal(result.outputPath, output);
  assert.equal(readFileSync(output, 'utf8'), result.text);
  const text = JSON.parse(result.text);
  assert.equal(text.stdin, 'Task handoff 中文\n\n\n- review "quoted"; $HOME & %USERPROFILE% !\n\nstdin content\n');
  assert.equal(realpathSync(text.cwd), realpathSync(root));
  assert.deepEqual(text.argv.slice(0, 5), ['exec', '-C', realpathSync(root), '-s', 'workspace-write']);
  assert.ok(text.argv.includes('--skip-git-repo-check'));
  assert.ok(text.argv.includes('model_reasoning_effort="high"'));
  assert.ok(!text.argv.some((arg: string) => arg.startsWith('service_tier=')));
  assert.ok(text.argv.includes('--model=model with spaces'));
  assert.ok(text.argv.includes('--thread-source=workspace'));
  assert.equal(text.argv.filter((arg: string) => arg === '--image=' + image).length, 2);
  const eventLog = readFileSync(events, 'utf8');
  assert.match(eventLog, /not-json\n/);
  assert.ok(eventLog.endsWith('{"type":"turn.completed"}'));
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { [realpathSync(root)]: 'thread-mock' });
});

test('CLI forwards fast, no-fast and explicit service tiers through -c', (t) => {
  const root = fixture(t);
  const args = ['run', '--cwd', root, '--codex-bin', mock, '--json'];
  for (const [flags, tier] of [
    [['--fast'], 'priority'], [['--no-fast'], 'default'], [['--service-tier', 'flex'], 'flex'],
    [['--service-tier=fast'], 'fast'],
  ] as const) {
    const result = invoke([...args, ...flags, 'prompt']);
    assert.equal(result.status, 0, result.stderr);
    const { argv } = JSON.parse(JSON.parse(result.stdout).text) as { argv: string[] };
    assert.deepEqual(argv.filter((arg) => arg.startsWith('service_tier=')), ['service_tier=' + JSON.stringify(tier)]);
    assert.equal(argv[argv.indexOf('service_tier=' + JSON.stringify(tier)) - 1], '-c');
    assert.ok(!argv.some((arg) => /^--(?:no-)?fast$|^--service-tier/.test(arg)));
  }
});

test('CLI rejects service-tier conflicts before starting Codex', (t) => {
  const root = fixture(t);
  const args = ['run', '--cwd', root, '--codex-bin', join(root, 'not-codex'), '--json'];
  for (const flag of ['--fast', '--no-fast']) {
    for (const flags of [[flag, '--service-tier=flex'], ['--service-tier=flex', flag]]) {
      const result = invoke([...args, ...flags, 'prompt']);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /--service-tier.*cannot be used with/);
      assert.match(result.stderr, new RegExp(flag));
      assert.doesNotMatch(result.stderr, /version of|No usable Codex/);
    }
  }
  const invalid = invoke([...args, '--service-tier=', 'prompt']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /expects a tier identifier/);
  assert.equal(JSON.parse(invalid.stdout).ok, false);
});

test('speed overrides are passed for all Codex execution modes', (t) => {
  const root = fixture(t);
  for (const mode of ['new', 'resume', 'fork', 'review'] as const) {
    const thread = mode === 'resume' || mode === 'fork' ? 'example' : undefined;
    const base = { sandbox: 'workspace-write' } as const;
    assert.ok(!codexArgs(base, root, mode, thread, true).some((arg) => arg.startsWith('service_tier=')));
    const args = codexArgs({ ...base, fast: false }, root, mode, thread, true);
    assert.deepEqual(args.slice(args.indexOf('-c'), args.indexOf('-c') + 2), ['-c', 'service_tier="default"']);
    assert.throws(() => codexArgs({ ...base, fast: false, serviceTier: 'flex' }, root, mode, thread, true), /cannot be combined/);
  }
});

test('configuredMcpServers extracts unique top-level bare and quoted server names', () => {
  assert.deepEqual(configuredMcpServers([
    '# [mcp_servers.commented]',
    '  # [mcp_servers.also_commented]',
    '[mcp_servers]',
    '[mcp_servers.node_repl]',
    '[mcp_servers.node_repl.env]',
    '  [ mcp_servers.playwright.tools.browser_click ] # nested table',
    '[mcp_servers.playwright]',
    '[mcp_servers."my.server"]',
    "[mcp_servers.'my.server'.env]",
    "[mcp_servers.'other.server']",
    '[mcp_servers."with space".env]',
    '[unrelated.mcp_servers.ignored]',
  ].join('\r\n')), ['node_repl', 'playwright', 'my.server', 'other.server', 'with space']);
  assert.deepEqual(configuredMcpServers(''), []);
});

test('readConfiguredMcpServers resolves CODEX_HOME or the default home and tolerates missing config', (t) => {
  const home = fixture(t);
  const custom = join(home, 'custom');
  assert.deepEqual(readConfiguredMcpServers({}, home), []);
  put(join(home, '.codex', 'config.toml'), '[mcp_servers.default]\n');
  put(join(custom, 'config.toml'), '[mcp_servers.custom]\n');
  assert.deepEqual(readConfiguredMcpServers({ CODEX_HOME: '' }, home), ['default']);
  assert.deepEqual(readConfiguredMcpServers({ CODEX_HOME: custom }, home), ['custom']);
});

test('run isolates configured MCP servers by default and --with-mcp opts out', (t) => {
  const root = fixture(t);
  const config = '[mcp_servers.node_repl]\n[mcp_servers.node_repl.env]\n[mcp_servers."my.server"]\n';
  const file = put(join(root, 'config.toml'), config);
  const env = { ...process.env, CODEX_HOME: root };
  const args = ['run', '--cwd', root, '--codex-bin', mock, '--model', 'example', '--reasoning', 'high', '--fast', '--json'];
  for (const withMcp of [false, true]) {
    const result = invoke([...args, ...(withMcp ? ['--with-mcp'] : []), 'prompt'], '', env);
    assert.equal(result.status, 0, result.stderr);
    const { argv } = JSON.parse(JSON.parse(result.stdout).text) as { argv: string[] };
    const expected = [
      '--model=example', '-c', 'model_reasoning_effort="high"', '-c', 'service_tier="priority"',
      '-c', 'approval_policy="never"', '-c', 'notify=[]',
      ...(withMcp ? [] : ['-c', 'mcp_servers.node_repl.enabled=false', '-c', 'mcp_servers."my.server".enabled=false']),
    ];
    assert.deepEqual(argv.slice(argv.indexOf('--model=example'), argv.indexOf('--thread-source=agy-codex')), expected);
    assert.equal(readFileSync(file, 'utf8'), config);
  }
});

test('run accepts explicit input without waiting for EOF on a silent stdin pipe', async (t) => {
  const root = fixture(t);
  const brief = put(join(root, 'brief.md'), 'from file');
  for (const [flags, expected] of [
    [['--brief', brief], 'from file'],
    [['positional'], 'positional'],
    [['--review', '--uncommitted'], ''],
  ] as const) {
    const started = Date.now();
    const child = spawn(process.execPath, ['--import', 'tsx', cli, 'run', '--cwd', root,
      '--codex-bin', mock, '--json', ...flags], {
      stdio: ['pipe', 'pipe', 'pipe'], timeout: 5000, env: { ...process.env, CODEX_HOME: root },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    // Deliberately leave child.stdin open, as a non-interactive runner might.
    const [code] = await once(child, 'close');
    assert.ok(Date.now() - started < 5000, flags.join(' ') + ' waited for stdin');
    assert.equal(code, 0, stderr);
    const report = JSON.parse(stdout) as RunReport;
    assert.equal(report.ok, true);
    assert.equal(JSON.parse(report.text).stdin, expected);
  }
});

function detachedEnv(root: string) {
  const pidFile = join(root, 'daemon.pid');
  return { ...process.env, CODEX_HOME: root, MOCK_DETACHED_PID_FILE: pidFile };
}

function stopDaemon(pidFile: string) {
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.ok(Number.isInteger(pid) && pid > 0);
  process.kill(pid);
}

test('run saves output and thread state after Codex exits with inherited pipes still open', (t) => {
  const root = fixture(t);
  const env = detachedEnv(root);
  const state = join(root, 'state.json');
  const output = join(root, 'final.md');
  const started = Date.now();
  try {
    const result = invoke(['run', '--cwd', root, '--codex-bin', mock, '--thread-state', state,
      '-o', output, '--json', 'prompt'], '', env);
    assert.ok(Date.now() - started < 3000, 'run should not wait for the daemon');
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout) as RunReport;
    assert.equal(report.ok, true);
    assert.equal(report.exitCode, 0);
    assert.equal(JSON.parse(report.text).stdin, 'prompt');
    assert.equal(readFileSync(output, 'utf8'), report.text);
    assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { [realpathSync(root)]: 'thread-mock' });
  } finally {
    stopDaemon(env.MOCK_DETACHED_PID_FILE);
  }
});

test('command preserves stdout and exit code when a detached descendant holds the pipes', async (t) => {
  const env = detachedEnv(fixture(t));
  const started = Date.now();
  try {
    const result = await command(mock, ['exec'], { env });
    assert.ok(Date.now() - started < 2000, 'command should not wait for the daemon');
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.endsWith('{"type":"turn.completed"}'));
  } finally {
    stopDaemon(env.MOCK_DETACHED_PID_FILE);
  }
});

test('run terminates a hung Codex tree after a completed turn without a trailing newline', (t) => {
  const root = fixture(t);
  const state = join(root, 'state.json');
  const output = join(root, 'final.md');
  const eventsLog = join(root, 'events.jsonl');
  const started = Date.now();
  const result = invoke(['run', '--cwd', root, '--codex-bin', mock, '--thread-state', state,
    '-o', output, '--events-log', eventsLog, '--exit-grace-ms', '200', '--json', 'prompt'], '',
  { ...process.env, CODEX_HOME: root, MOCK_HANG_AFTER_TURN: 'true', MOCK_SPAWN_SUBCHILD: 'true' });
  assert.ok(Date.now() - started < 5000, 'run should exit within 5 seconds');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout) as RunReport;
  assert.equal(report.ok, true);
  assert.equal(report.status, 'completed');
  assert.equal(report.exitCode, 0);
  assert.equal(report.threadId, 'thread-mock');
  assert.equal(readFileSync(output, 'utf8'), report.text);
  assert.ok(readFileSync(eventsLog, 'utf8').endsWith('{"type":"turn.completed"}'));
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { [realpathSync(root)]: 'thread-mock' });
});

test('run terminates hung Codex after a failed turn without updating thread-state', (t) => {
  const root = fixture(t);
  const original = JSON.stringify({ [realpathSync(root)]: 'do-not-change' });
  const state = put(join(root, 'state.json'), original);
  const started = Date.now();
  const result = invoke(['run', '--cwd', root, '--codex-bin', mock, '--thread-state', state,
    '--new', '--exit-grace-ms', '200', '--json', 'prompt'], '',
  { ...process.env, CODEX_HOME: root, MOCK_HANG_AFTER_TURN: 'true', MOCK_FAIL: 'true' });
  assert.ok(Date.now() - started < 5000, 'run should exit within 5 seconds');
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout) as RunReport;
  assert.equal(report.ok, false);
  assert.equal(report.status, 'failed');
  assert.equal(report.exitCode, 1);
  assert.equal(readFileSync(state, 'utf8'), original);
});

test('command timeout terminates a process tree holding its streams open', async () => {
  const started = Date.now();
  const result = await command(mock, ['exec'], {
    timeout: 1000,
    env: { ...process.env, MOCK_HANG_AFTER_TURN: 'true', MOCK_SPAWN_SUBCHILD: 'true' },
  });
  assert.ok(Date.now() - started < 5000, 'command should exit within 5 seconds');
  assert.equal(result.code, 124, result.stderr);
  assert.match(result.stdout, /"type":"turn.completed"/);
});

test('run rejects invalid exit grace periods before launching Codex in text and JSON modes', (t) => {
  const root = fixture(t);
  const args = ['run', '--cwd', root, '--codex-bin', join(root, 'not-codex')];
  for (const value of ['-1', 'abc', '1.5', 'Infinity']) {
    for (const json of [false, true]) {
      const result = invoke([...args, ...(json ? ['--json'] : []), '--exit-grace-ms', value, 'prompt']);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /--exit-grace-ms expects a non-negative finite integer/);
      assert.doesNotMatch(result.stderr, /version of|No usable Codex/);
      if (json) {
        const report = JSON.parse(result.stdout) as RunReport;
        assert.equal(report.ok, false);
        assert.equal(report.codexBin, null);
        assert.equal(report.exitCode, 1);
      } else {
        assert.equal(result.stdout, '');
      }
    }
  }
});

test('run resumes saved workspace threads, --new replaces the mapping, and --fork records a new ID', (t) => {
  const root = fixture(t);
  const state = put(join(root, 'state.json'), JSON.stringify({ [realpathSync(root)]: 'existing', other: 'preserve' }));
  const args = ['run', '--cwd', root, '--codex-bin', mock, '--thread-state', state, '--json'];
  const resumed = invoke([...args, 'delta only']);
  assert.equal(resumed.status, 0, resumed.stderr);
  const result = JSON.parse(resumed.stdout) as RunReport;
  assert.equal(result.resumed, true);
  assert.equal(result.threadId, 'existing');
  assert.deepEqual(JSON.parse(result.text).argv.slice(-3), ['--', 'existing', '-']);

  const fresh = invoke([...args, '--new', 'fresh']);
  assert.equal(fresh.status, 0, fresh.stderr);
  const freshResult = JSON.parse(fresh.stdout) as RunReport;
  assert.equal(freshResult.resumed, false);
  assert.ok(JSON.parse(freshResult.text).argv.includes('--thread-source=agy-codex'));
  assert.equal(JSON.parse(readFileSync(state, 'utf8'))[realpathSync(root)], 'thread-fresh');

  const fork = invoke([...args, '--fork', 'thread-fresh', 'fork delta']);
  assert.equal(fork.status, 0, fork.stderr);
  assert.equal(JSON.parse(fork.stdout).threadId, 'thread-fork');
  assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { [realpathSync(root)]: 'thread-fork', other: 'preserve' });
});

test('run leaves thread-state intact for reviews and failed turns and propagates exit code', (t) => {
  const root = fixture(t);
  const original = JSON.stringify({ [realpathSync(root)]: 'do-not-change' });
  const state = put(join(root, 'state.json'), original);
  const args = ['run', '--cwd', root, '--codex-bin', mock, '--thread-state', state, '--json'];
  const review = invoke([...args, '--review', '--uncommitted']);
  assert.equal(review.status, 0, review.stderr);
  const { argv } = JSON.parse(JSON.parse(review.stdout).text);
  assert.ok(argv.includes('review') && argv.includes('--uncommitted') && !argv.includes('resume'));
  assert.equal(readFileSync(state, 'utf8'), original);
  const fail = invoke([...args, '--new', 'fresh'], '', { ...process.env, MOCK_FAIL: 'true' });
  assert.equal(fail.status, 7, fail.stderr);
  assert.equal(JSON.parse(fail.stdout).ok, false);
  assert.equal(readFileSync(state, 'utf8'), original);
});

test('run refuses overlapping artifacts and malformed state without overwriting them', (t) => {
  const root = fixture(t);
  const file = put(join(root, 'input.txt'), 'preserve me');
  const args = ['run', '--cwd', root, '--codex-bin', mock, '--json'];
  const overlap = invoke([...args, '--brief', file, '-o', file]);
  assert.equal(overlap.status, 1);
  assert.match(overlap.stderr, /must not overlap/);
  assert.equal(JSON.parse(overlap.stdout).status, 'failed');
  const state = invoke([...args, '--thread-state', file, 'prompt']);
  assert.equal(state.status, 1);
  assert.match(state.stderr, /Invalid thread-state/);
  assert.equal(readFileSync(file, 'utf8'), 'preserve me');
});

test('Git worktrees are recognized and dangerous bypass must be explicitly selected', (t) => {
  const root = fixture(t);
  put(join(root, '.git'), 'gitdir: /some/elsewhere\n');
  const subdir = join(root, 'subdir');
  const args = codexArgs({ sandbox: 'workspace-write' }, subdir, 'new', undefined, true);
  assert.ok(!args.includes('--skip-git-repo-check'));
  assert.ok(args.includes('-s'));
  assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));
  const explicit = codexArgs({ sandbox: 'workspace-write', dangerouslyBypassApprovalsAndSandbox: true }, subdir, 'new', undefined, true);
  assert.ok(!explicit.includes('-s'));
  assert.ok(explicit.includes('--dangerously-bypass-approvals-and-sandbox'));
});
