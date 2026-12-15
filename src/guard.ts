import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hasCodexExecutable } from './environment.js';
import { managedFile, missing, writeAtomic } from './fs.js';

type Decision = { decision: 'allow' } | { decision: 'deny'; reason: string };
const allow: Decision = { decision: 'allow' };
const deny = (reason: string): Decision => ({ decision: 'deny', reason });
const handoff = 'delegate the remaining work to agy-codex run and request a pointer-backed evidence brief.';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const day = 24 * 60 * 60 * 1000;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const immediate = new Set('adb fastboot gradlew xcodebuild ssh scp rsync sftp pytest unittest cmake make ninja gradle mvn torchrun'.split(' '));
const packageManagers = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const packageActions = new Set(['install', 'i', 'ci', 'test', 'build', 'run']);
const cargoActions = new Set(['build', 'test', 'run']);
const valueOptions = new Set(['--prefix', '--cwd', '--dir', '--directory', '-C', '--filter', '-F',
  '--config', '-c', '--profile', '-p', '--registry', '--python', '--target-dir',
  '--model', '-m', '--sandbox', '-s', '--ask-for-approval', '-a']);
const assignment = /^(?:\$env:)?[A-Za-z_][\w]*=/i;
const basename = (word: string) => win32.basename(word).replace(/\.(exe|cmd|bat|ps1|sh)$/i, '').toLowerCase();

/** Best-effort shell words, not a shell interpreter: never expand or execute input. */
function* shellCommands(source: string): Generator<string[]> {
  let words: string[] = [];
  let word = '';
  let started = false;
  let quote = '';
  const flush = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    const next = source[i + 1];
    const windows = process.platform === 'win32';
    const escaped = windows && char === '`' && quote !== "'"
      || !windows && char === '\\' && (quote === '"'
        ? next !== undefined && /["$`\\\n]/.test(next)
        : !quote && next !== undefined && /[\s"'#;&|()\\]/.test(next));
    if (escaped && next !== undefined) {
      if (next !== '\n') { word += next; started = true; }
      i++;
    } else if (quote) {
      if (char === quote) {
        if (windows && source[i + 1] === quote) { word += quote; i++; }
        else quote = '';
      } else word += char;
    } else if (char === '"' || char === "'") {
      started = true;
      quote = char;
    } else if (char === '#' && !started) {
      const newline = source.indexOf('\n', i);
      i = newline === -1 ? source.length : newline - 1;
    } else if (char === '\n' || ';|&()'.includes(char)) {
      // A redirect duplication such as 2>&1 is not a command separator.
      if (char === '&' && /[<>]/.test(source[i - 1] ?? '')) word += char;
      else {
        flush();
        if (words.length) yield words;
        words = [];
      }
    } else if (/\s/.test(char)) {
      flush();
    } else {
      started = true;
      word += char;
    }
  }
  if (!quote) {
    flush();
    if (words.length) yield words;
  }
}

function subcommand(args: string[]) {
  let index = 0;
  for (; index < args.length; index++) {
    const word = args[index]!;
    if (word === '--') return args[index + 1]?.toLowerCase();
    if (!word.startsWith('-')) return word.toLowerCase();
    if (valueOptions.has(word)) index++;
  }
  return undefined;
}

function* invocations(source: string, depth = 0): Generator<{ name: string; args: string[] }> {
  for (const words of shellCommands(source)) {
    let index = 0;
    while (index < words.length) {
      const word = words[index++]!;
      if (assignment.test(word)) continue;
      const name = basename(word);
      if (['env', 'sudo', 'command', 'exec', 'time', 'nohup', 'call'].includes(name)) {
        let lookup = false;
        while (words[index]?.startsWith('-')) {
          const flag = words[index++]!;
          if (flag === '--') break;
          // "command -v ssh" is a lookup, not an ssh invocation.
          if (name === 'command' && /^-[pvV]*[vV][pvV]*$/.test(flag)) lookup = true;
          if (['-u', '--unset', '-g', '--group', '--user', '--chdir'].includes(flag)) index++;
        }
        if (lookup) break;
        continue;
      }
      const args = words.slice(index);
      const flag = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'].includes(name) ? /^-[a-z]*c[a-z]*$/i
        : ['pwsh', 'powershell'].includes(name) ? /^-(?:c|command)$/i
          : name === 'cmd' ? /^\/[ck]$/i : undefined;
      if (flag && depth < 3) {
        const nested = args.findIndex((arg) => flag.test(arg));
        if (nested >= 0 && args[nested + 1]) {
          yield* invocations(name === 'cmd' || ['pwsh', 'powershell'].includes(name)
            ? args.slice(nested + 1).join(' ') : args[nested + 1]!, depth + 1);
          break;
        }
      }
      if (/^python(?:\d+(?:\.\d+)?)?$/.test(name)) {
        const module = args.indexOf('-m');
        if (module >= 0 && ['pip', 'pytest', 'unittest'].includes(args[module + 1] ?? '')) {
          yield { name: args[module + 1]!, args: args.slice(module + 2) };
          break;
        }
      }
      yield { name, args };
      break;
    }
  }
}

function gatedCommand(name: string, args: string[]) {
  return immediate.has(name)
    || packageManagers.has(name) && packageActions.has(subcommand(args) ?? '')
    || name === 'cargo' && cargoActions.has(subcommand(args[0]?.startsWith('+') ? args.slice(1) : args) ?? '')
    || /^pip(?:\d+(?:\.\d+)?)?$/.test(name) && subcommand(args) === 'install';
}

const docs = new Set('.md .mdx .txt .rst .adoc .mmd .mermaid .drawio'.split(' '));
const code = new Set('.ts .tsx .js .jsx .mjs .cjs .py .kt .kts .java .c .cc .cpp .h .hpp .rs .go .swift .sh .zsh .bash .ps1 .html .css .scss .vue .svelte .sql .gradle .proto'.split(' '));

function fileDecision(path: string, artifactDirectory: unknown, cwd: unknown): Decision {
  const windows = process.platform === 'win32' || [path, cwd, artifactDirectory].some((value) =>
    typeof value === 'string' && /^(?:[a-z]:|\\\\)/i.test(value));
  const normalize = (value: string) => {
    const slash = value.replace(/\\/g, '/');
    const absolute = typeof cwd === 'string' && !posix.isAbsolute(slash) && !win32.isAbsolute(value)
      ? cwd.replace(/\\/g, '/') + '/' + slash : slash;
    const normalized = windows ? win32.normalize(absolute).replace(/\\/g, '/').toLowerCase() : posix.normalize(absolute);
    return normalized === '/' ? normalized : normalized.replace(/\/$/, '');
  };
  const target = normalize(path);
  const extension = posix.extname(target).toLowerCase();
  if (docs.has(extension) || /(?:^|\/)\.gemini\/(?:antigravity\/brain|config)(?:\/|$)/.test(target)) return allow;
  if (typeof artifactDirectory === 'string' && artifactDirectory.trim()) {
    const root = normalize(artifactDirectory);
    if (root && (target === root || target.startsWith(root.endsWith('/') ? root : root + '/'))) return allow;
  }
  return code.has(extension)
    ? deny('Direct source, script, and build edits belong in a Codex handoff; ' + handoff)
    : allow;
}

async function countTurn(path: string, key: string, now: number): Promise<number> {
  const lock = path + '.lock';
  let fd: number;
  for (let attempt = 0; ; attempt++) {
    try {
      fd = openSync(lock, 'wx', 0o600);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 3) throw error;
      // Recover from a killed hook; a normal writer holds the lock for only a few ms.
      try {
        if (now - lstatSync(lock).mtimeMs > 60_000) rmSync(lock, { force: true });
      } catch (error) {
        if (!missing(error)) throw error;
      }
      await delay(3);
    }
  }
  try {
    const previous: unknown = JSON.parse(managedFile(path)?.text ?? '{}');
    if (!object(previous)) throw new Error('Invalid guard state');
    const state: Record<string, { count: number; updated: number }> = {};
    for (const [id, entry] of Object.entries(previous)) {
      if (/^[a-f0-9]{64}$/.test(id) && object(entry) && typeof entry.count === 'number'
        && Number.isInteger(entry.count) && entry.count > 0 && typeof entry.updated === 'number' && now - entry.updated <= day) {
        state[id] = { count: entry.count, updated: entry.updated };
      }
    }
    const count = Math.min(4, (state[key]?.count ?? 0) + 1);
    delete state[key];
    // Keep the file small even on busy machines; always retain this turn.
    const entries = Object.entries(state).sort(([, first], [, second]) => second.updated - first.updated);
    writeAtomic(path, JSON.stringify({ ...Object.fromEntries(entries.slice(0, 511)), [key]: { count, updated: now } }));
    return count;
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
  }
}

interface GuardOptions {
  env?: NodeJS.ProcessEnv;
  hasCodex?: (env: NodeJS.ProcessEnv) => boolean;
  statePath?: string;
  now?: number;
}

export async function guard(input: string, options: GuardOptions = {}): Promise<Decision> {
  try {
    const env = options.env ?? process.env;
    if (env.AGY_CODEX_BYPASS_GUARD === '1') return allow;
    const payload: unknown = JSON.parse(input);
    if (!object(payload) || !object(payload.toolCall)) return allow;
    const { name, args } = payload.toolCall;
    if (!object(args) || typeof name !== 'string' || !['run_command', 'edit_file', 'write_file'].includes(name)) return allow;
    if (!(options.hasCodex ?? hasCodexExecutable)(env)) return allow;

    if (name === 'edit_file' || name === 'write_file') {
      const path = args.Path ?? args.path;
      return typeof path === 'string' ? fileDecision(path, payload.artifactDirectoryPath, payload.cwd) : allow;
    }
    if (name !== 'run_command') return allow;
    const command = args.CommandLine ?? args.commandLine;
    if (typeof command !== 'string' || !command.trim()) return allow;
    const calls = [...invocations(command)];
    if (calls.some(({ name, args }) =>
      name === 'agy-codex' || name === 'codex-task' || name === 'codex' && subcommand(args) === 'exec')) return allow;
    if (calls.some(({ name, args }) => gatedCommand(name, args))) {
      return deny('Device, remote, build, and test commands require Turn-1 offload; ' + handoff);
    }
    if (typeof payload.conversationId !== 'string' || !payload.conversationId || typeof payload.lastUserInput !== 'string') return allow;
    const statePath = options.statePath ?? join(tmpdir(), 'agy-codex-guard-' + sha256(homedir()).slice(0, 16) + '.json');
    const key = sha256(JSON.stringify([payload.conversationId, sha256(payload.lastUserInput)]));
    return (await countTurn(statePath, key, options.now ?? Date.now())) <= 3 ? allow
      : deny('The three-command local lookup limit is reached for this turn; ' + handoff);
  } catch {
    return allow;
  }
}

export async function guardStdin(): Promise<Decision> {
  try {
    if (process.env.AGY_CODEX_BYPASS_GUARD === '1') return allow;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 4 * 1024 * 1024) return allow;
      chunks.push(buffer);
    }
    return await guard(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return allow;
  }
}
