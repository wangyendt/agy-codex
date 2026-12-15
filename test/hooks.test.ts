import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guardHookKey, hookStatus, planHook } from '../src/hooks.js';
import { doctor, setup, uninstall, upgrade } from '../src/management.js';
import type { ManagementDeps } from '../src/management.js';
import { formatDoctor } from '../src/output.js';
import { apply, paths } from '../src/rules.js';
import { fixture, put } from './fixture.js';

const hookPath = (home: string) => join(home, 'config', 'hooks.json');
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const user = { 'my-hooks': { enabled: false, SessionStart: [{ command: 'custom' }] }, future: ['unchanged'] };
const entry = {
  PreToolUse: [{
    matcher: 'run_command|edit_file|write_file',
    hooks: [{ type: 'command', command: 'agy-codex guard', timeout: 5 }],
  }],
};
const services: ManagementDeps = {
  env: {}, interactive: false, ask: async () => false,
  exec: async () => ({ code: 1, stdout: '', stderr: '' }),
};

test('setup/upgrade merge only the managed entry; uninstall preserves user hooks', async (t) => {
  const geminiHome = fixture(t);
  const path = put(hookPath(geminiHome), JSON.stringify(user));
  const options = { geminiHome, installDeps: false, syncSkill: false };
  await setup(options, services);
  assert.deepEqual(read(path), { ...user, [guardHookKey]: entry });
  assert.deepEqual((await setup(options, services)).files, []);
  put(path, JSON.stringify({ ...user, [guardHookKey]: { enabled: false } }));
  const report = await upgrade({ ...options, only: 'agy-codex' }, services);
  assert.ok(report.files.some((file) => file.path === path && file.action === 'write'));
  assert.deepEqual(read(path), { ...user, [guardHookKey]: entry });
  uninstall(options);
  assert.deepEqual(read(path), user);
  assert.deepEqual(uninstall(options).files, []);
});

test('clean uninstall removes a managed-only hook file; dry run leaves it intact', (t) => {
  const home = fixture(t);
  const path = hookPath(home);
  const preview = apply(planHook(home, true), true);
  assert.deepEqual(preview.files, [{ path, action: 'write' }]);
  assert.equal(existsSync(path), false);
  apply(planHook(home, true), false);
  assert.deepEqual(uninstall({ geminiHome: home, dryRun: true }).files, [{ path, action: 'remove' }]);
  assert.deepEqual(read(path), { [guardHookKey]: entry });
  uninstall({ geminiHome: home });
  assert.equal(existsSync(path), false);
});

test('--no-hook skips installation and removes an existing managed hook without touching others', async (t) => {
  const geminiHome = fixture(t);
  const path = hookPath(geminiHome);
  const opts = { geminiHome, hook: false, installDeps: false, syncSkill: false };
  await setup(opts, services);
  assert.equal(existsSync(path), false);
  put(path, JSON.stringify({ ...user, [guardHookKey]: entry }));
  await upgrade({ ...opts, only: 'agy-codex' }, services);
  assert.deepEqual(read(path), user);
});

test('doctor reports missing, outdated, and managed hook status in JSON and formatted output', async (t) => {
  const geminiHome = fixture(t);
  const path = hookPath(geminiHome);
  const check = async (status: 'missing' | 'outdated' | 'managed') => {
    const report = await doctor({ geminiHome, offline: true }, services);
    assert.deepEqual(report.hook, { path, key: guardHookKey, status });
    assert.ok(formatDoctor(report).includes('Hook: ' + status + ' — ' + path + ' (' + guardHookKey + ')'));
  };
  await check('missing');
  put(path, JSON.stringify(user));
  await check('missing');
  put(path, JSON.stringify({ ...user, [guardHookKey]: { PreToolUse: [] } }));
  await check('outdated');
  apply(planHook(geminiHome, true), false);
  await check('managed');
});

test('malformed hook JSON is never overwritten and blocks unrelated config writes', async (t) => {
  const geminiHome = fixture(t);
  const path = put(hookPath(geminiHome), '[invalid]');
  assert.equal(hookStatus(geminiHome).status, 'outdated');
  await assert.rejects(setup({ geminiHome, installDeps: false }, services), /invalid hooks\.json/);
  assert.throws(() => uninstall({ geminiHome }), /invalid hooks\.json/);
  assert.equal(readFileSync(path, 'utf8'), '[invalid]');
  assert.equal(existsSync(paths(geminiHome).agents), false);
});
