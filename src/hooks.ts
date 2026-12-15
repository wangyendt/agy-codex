import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { managedFile } from './fs.js';
import type { RulePlan } from './rules.js';

export const guardHookKey = 'agy-codex-guard';
const entry = {
  PreToolUse: [{
    matcher: 'run_command|edit_file|write_file',
    hooks: [{ type: 'command', command: 'agy-codex guard', timeout: 5 }],
  }],
};

function readHooks(path: string) {
  const file = managedFile(path);
  if (!file) return { hooks: {} as Record<string, unknown> };
  try {
    const hooks: unknown = JSON.parse(file.text.replace(/^\uFEFF/, ''));
    if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) throw new Error('Expected a JSON object');
    return { file, hooks: hooks as Record<string, unknown> };
  } catch (error) {
    throw new Error(path + ': invalid hooks.json (' + (error as Error).message + ')');
  }
}

export function planHook(home: string, enabled: boolean): RulePlan {
  const path = join(home, 'config', 'hooks.json');
  const { file, hooks } = readHooks(path);
  const plan: RulePlan = { changes: [], warnings: [] };
  if (enabled) {
    if (isDeepStrictEqual(hooks[guardHookKey], entry)) return plan;
    hooks[guardHookKey] = entry;
  } else {
    if (!Object.hasOwn(hooks, guardHookKey)) return plan;
    delete hooks[guardHookKey];
  }
  plan.changes.push(Object.keys(hooks).length
    ? { path, action: 'write', text: JSON.stringify(hooks, null, 2) + '\n', mode: file?.mode ?? 0o600 }
    : { path, action: 'remove' });
  return plan;
}

export function hookStatus(home: string) {
  const path = join(home, 'config', 'hooks.json');
  let status: 'managed' | 'missing' | 'outdated';
  try {
    const { hooks } = readHooks(path);
    status = !Object.hasOwn(hooks, guardHookKey) ? 'missing'
      : isDeepStrictEqual(hooks[guardHookKey], entry) ? 'managed' : 'outdated';
  } catch {
    status = 'outdated';
  }
  return { path, key: guardHookKey, status };
}
