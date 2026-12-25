import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { detectProxy, findCodex, probe } from './environment.js';
import { managedFile, readOptional, writeAtomic } from './fs.js';
import { launch, terminateTree } from './process.js';

export const sandboxes = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export const defaultThreadSource = 'agy-codex';
type Sandbox = (typeof sandboxes)[number];

export interface RunOpts {
  cwd?: string;
  brief?: string;
  resume?: string;
  fork?: string;
  review?: boolean;
  uncommitted?: boolean;
  base?: string;
  commit?: string;
  threadState?: string;
  new?: boolean;
  sandbox: Sandbox;
  dangerouslyBypassApprovalsAndSandbox?: boolean;
  skipGitRepoCheck?: boolean;
  model?: string;
  reasoning?: string;
  fast?: boolean;
  serviceTier?: string;
  threadSource?: string;
  image?: string[];
  output?: string;
  eventsLog?: string;
  codexBin?: string;
  withMcp?: boolean;
  exitGraceMs?: number;
  json?: boolean;
}

export interface RunReport {
  ok: boolean;
  status: 'completed' | 'failed';
  threadId: string | null;
  resumed: boolean;
  codexBin: string | null;
  codexVersion: string | null;
  exitCode: number;
  outputPath: string | null;
  text: string;
}

const abs = (path?: string) => path === undefined ? undefined : resolve(path);
type State = Record<string, string>;

function loadState(file: string) {
  const current = managedFile(file);
  if (!current) return { data: {} as State, mode: 0o600 };
  try {
    const value: unknown = JSON.parse(current.text);
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.values(value).some((item) => typeof item !== 'string' || !item.trim())) throw new Error('Invalid map');
    return { data: value as State, mode: current.mode };
  } catch {
    throw new Error('Invalid thread-state file (expected a JSON object mapping workspace paths to thread IDs): ' + file);
  }
}

export function isGitWorkspace(workspace: string): boolean {
  for (let dir = workspace; ; dir = dirname(dir)) {
    if (existsSync(resolve(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

function pathIdentity(path: string): string {
  let identity;
  try { identity = realpathSync(path); } catch {
    try { identity = resolve(realpathSync(dirname(path)), basename(path)); }
    catch { identity = path; }
  }
  return ['win32', 'darwin'].includes(process.platform) ? identity.toLowerCase() : identity;
}

function checkDistinct(outputs: Array<string | undefined>, inputs: Array<string | undefined>) {
  const used = new Set(outputs.filter((path): path is string => path !== undefined).map(pathIdentity));
  if (used.size !== outputs.filter((path) => path !== undefined).length || inputs.some((path) => path && used.has(pathIdentity(path)))) {
    throw new Error('Thread state, final output, and events log must not overlap each other or an input file.');
  }
  for (const path of outputs) if (path) managedFile(path);
}

async function stdinText(hasExplicitInput: boolean): Promise<string> {
  const { stdin } = process;
  if (stdin.isTTY || stdin.readableEnded || stdin.destroyed) return '';
  stdin.setEncoding('utf8');
  let input = '';
  if (hasExplicitInput) {
    // Only the first chunk has a deadline. Once input starts, preserve it through EOF.
    input = await new Promise<string>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(idle);
        stdin.off('data', onData).off('end', onEnd).off('close', onEnd).off('error', onError);
      };
      const onData = (chunk: string) => {
        stdin.pause();
        cleanup();
        resolve(chunk);
      };
      const onEnd = () => { cleanup(); resolve(''); };
      const onError = (error: Error) => { cleanup(); reject(error); };
      const idle = setTimeout(() => {
        stdin.pause();
        if ('unref' in stdin && typeof stdin.unref === 'function') stdin.unref();
        onEnd();
      }, 150);
      stdin.once('end', onEnd).once('close', onEnd).once('error', onError).once('data', onData);
    });
    if (!input) return '';
  }
  for await (const chunk of stdin) input += chunk;
  return input;
}

type RunMode = 'new' | 'resume' | 'fork' | 'review';

export function configuredMcpServers(toml: string): string[] {
  const names = new Set<string>();
  for (const line of toml.split(/\r?\n/)) {
    const key = /^\s*\[\s*mcp_servers\.\s*("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+)\s*(?:\.[^\]]+)?\]/.exec(line)?.[1];
    if (key === undefined) continue;
    if (key.startsWith('"')) {
      try { names.add(JSON.parse(key) as string); }
      catch { /* Ignore malformed quoted keys. */ }
    } else {
      names.add(key.startsWith("'") ? key.slice(1, -1) : key);
    }
  }
  return [...names];
}

export function readConfiguredMcpServers(env = process.env, home = homedir()): string[] {
  const text = readOptional(join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'));
  return text === undefined ? [] : configuredMcpServers(text);
}

export function codexArgs(options: RunOpts, cwd: string, mode: RunMode, thread: string | undefined, hasPrompt: boolean, disabledMcps: readonly string[] = []): string[] {
  // Sandbox and --cd are parent-only options for the exec subcommands.
  const args = ['exec', '-C', cwd];
  if (!options.dangerouslyBypassApprovalsAndSandbox) args.push('-s', options.sandbox);
  if (mode !== 'new') args.push(mode);
  args.push('--json');
  if (options.dangerouslyBypassApprovalsAndSandbox) args.push('--dangerously-bypass-approvals-and-sandbox');
  if (options.skipGitRepoCheck || !isGitWorkspace(cwd)) args.push('--skip-git-repo-check');
  if (options.model) args.push('--model=' + options.model);
  if (options.reasoning) args.push('-c', 'model_reasoning_effort=' + JSON.stringify(options.reasoning));
  if (options.serviceTier !== undefined && options.fast !== undefined) {
    throw new Error('--service-tier cannot be combined with --fast or --no-fast.');
  }
  // Use the stable config override rather than assuming Codex has a dedicated speed flag.
  const tier = options.serviceTier ?? (options.fast === undefined ? undefined : options.fast ? 'priority' : 'default');
  if (tier !== undefined) {
    if (!/^[a-z\d][a-z\d_-]*$/i.test(tier)) throw new Error('--service-tier expects a tier identifier (e.g. priority, default, flex).');
    args.push('-c', 'service_tier=' + JSON.stringify(tier));
  }
  args.push('-c', 'approval_policy="never"', '-c', 'notify=[]');
  for (const name of disabledMcps) {
    const key = /^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name);
    args.push('-c', 'mcp_servers.' + key + '.enabled=false');
  }
  const threadSource = options.threadSource ?? defaultThreadSource;
  if (threadSource) args.push('--thread-source=' + threadSource);
  for (const image of options.image ?? []) args.push('--image=' + resolve(image));
  if (options.uncommitted) args.push('--uncommitted');
  if (options.base) args.push('--base=' + options.base);
  if (options.commit) args.push('--commit=' + options.commit);
  if (thread) args.push('--', thread);
  if (hasPrompt) args.push('-');
  return args;
}

interface Events {
  threadId: string | null;
  text: string;
  completed: boolean;
  failed: boolean;
}

export function acceptEvent(line: string, events: Events): void {
  let data: unknown;
  try { data = JSON.parse(line); } catch { return; }
  if (!data || typeof data !== 'object' || !('type' in data)) return;
  if (data.type === 'thread.started' && 'thread_id' in data && typeof data.thread_id === 'string' && data.thread_id.trim()) {
    events.threadId = data.thread_id;
  } else if (data.type === 'item.completed' && 'item' in data && data.item && typeof data.item === 'object'
    && 'type' in data.item && data.item.type === 'agent_message' && 'text' in data.item && typeof data.item.text === 'string') {
    events.text = data.item.text;
  } else if (data.type === 'turn.completed') {
    events.completed = true;
  } else if (data.type === 'turn.failed') {
    events.failed = true;
  }
}

async function execute(bin: string, args: string[], cwd: string, prompt: string, env: NodeJS.ProcessEnv, events: Events, eventsLog?: string, exitGraceMs = 5000) {
  if (eventsLog) await mkdir(dirname(eventsLog), { recursive: true });
  const log = eventsLog ? await open(eventsLog, 'w', 0o600) : undefined;
  let graceTimer: NodeJS.Timeout | undefined;
  let forceTimer: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;
  try {
    const child = launch(bin, args, { cwd, env });
    const exitDrainMs = exitGraceMs > 0 ? Math.min(exitGraceMs, 500) : 500;
    let exited = false;
    let detachedByExit = false;
    let startError: Error | undefined;
    let forcedAfterTurn = false;
    let finish!: (code: number) => void;
    const finished = new Promise<number>((resolve) => { finish = resolve; });
    const status = (code: number | null, signal: NodeJS.Signals | null) =>
      code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
    const detach = (code: number) => {
      // A daemon may still own the other ends. Release only our handles.
      detachedByExit = true;
      child.stderr.unpipe(process.stderr);
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
      child.unref();
      finish(code);
    };
    child.on('error', (error) => { startError = error; });
    child.on('exit', (code, signal) => {
      exited = true;
      clearTimeout(graceTimer);
      clearTimeout(forceTimer);
      const exitResult = status(code, signal);
      if (!detachedByExit) drainTimer = setTimeout(() => detach(exitResult), exitDrainMs).unref();
    });
    child.on('close', (code, signal) => {
      clearTimeout(drainTimer);
      finish(status(code, signal));
    });
    const watchExit = () => {
      if (exited || !(events.completed || events.failed) || exitGraceMs === 0 || graceTimer) return;
      graceTimer = setTimeout(() => {
        forcedAfterTurn = true;
        terminateTree(child, false);
        forceTimer = setTimeout(() => {
          if (process.platform !== 'win32') terminateTree(child, true);
          detach(1);
        }, 1000).unref();
      }, exitGraceMs).unref();
    };
    child.stderr.pipe(process.stderr, { end: false });
    child.stdin.on('error', () => { /* An early Codex exit is reported by the process status. */ });
    child.stdin.end(prompt);
    const decoder = new StringDecoder('utf8');
    let tail = '';
    try {
      for await (const chunk of child.stdout) {
        if (log) await log.writeFile(chunk as Buffer);
        const lines = (tail + decoder.write(chunk as Buffer)).split('\n');
        tail = lines.pop() ?? '';
        for (const line of lines) acceptEvent(line, events);
        // A terminal event may be flushed without a final newline while Codex is still running.
        if (tail.trim().endsWith('}')) {
          try {
            const data: unknown = JSON.parse(tail);
            if (data && typeof data === 'object' && 'type' in data
              && (data.type === 'turn.completed' || data.type === 'turn.failed')) {
              acceptEvent(tail, events);
              tail = '';
            }
          } catch { /* Wait for the next chunk if this is incomplete JSON. */ }
        }
        watchExit();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (!detachedByExit || (code !== 'ERR_STREAM_PREMATURE_CLOSE' && code !== 'ABORT_ERR')) {
        terminateTree(child, true);
        await finished;
        throw error;
      }
    }
    acceptEvent(tail + decoder.end(), events);
    watchExit();
    const code = await finished;
    if (startError) throw startError;
    if (forcedAfterTurn) return events.failed ? 1 : 0;
    return code === 0 && events.failed ? 1 : code;
  } finally {
    clearTimeout(graceTimer);
    clearTimeout(forceTimer);
    clearTimeout(drainTimer);
    await log?.close();
  }
}

export async function run(options: RunOpts, positional?: string): Promise<RunReport> {
  const report: RunReport = {
    ok: false, status: 'failed', threadId: null, resumed: false, codexBin: null,
    codexVersion: null, exitCode: 1, outputPath: null, text: '',
  };
  try {
    if (options.exitGraceMs !== undefined && (!Number.isInteger(options.exitGraceMs) || options.exitGraceMs < 0)) {
      throw new Error('--exit-grace-ms expects a non-negative finite integer.');
    }
    const cwd = realpathSync(resolve(options.cwd ?? process.cwd()));
    if (!statSync(cwd).isDirectory()) throw new Error('--cwd is not a directory: ' + cwd);
    const output = abs(options.output);
    const stateFile = abs(options.threadState);
    const eventsLog = abs(options.eventsLog);
    const briefFile = abs(options.brief);
    const reviewTargets = [options.uncommitted, options.base !== undefined, options.commit !== undefined].filter(Boolean).length;
    if ((!options.review && reviewTargets) || reviewTargets > 1) throw new Error('Choose at most one of --uncommitted, --base or --commit with --review.');
    if ([options.review, options.fork !== undefined, options.resume !== undefined].filter(Boolean).length > 1
      || (options.new && (options.resume || options.fork))) throw new Error('--review, --resume and --fork are mutually exclusive; --new is for a fresh run.');
    if (options.resume?.trim() === '' || options.fork?.trim() === '') throw new Error('Thread ID must not be empty.');
    if (options.review && options.image?.length) throw new Error('Codex review does not accept image attachments.');
    const override = abs(options.codexBin);
    checkDistinct([output, stateFile, eventsLog], [briefFile, override, ...(options.image ?? []).map((path) => resolve(path))]);
    const state = stateFile && !options.review ? loadState(stateFile).data : undefined;
    const saved = state && Object.hasOwn(state, cwd) ? state[cwd] : undefined;
    const thread = options.fork ?? options.resume ?? (options.new || options.review ? undefined : saved);
    const mode = options.review ? 'review' : options.fork ? 'fork' : thread ? 'resume' : 'new';
    const brief = briefFile ? readOptional(briefFile) : undefined;
    if (briefFile && brief === undefined) throw new Error('Brief not found: ' + briefFile);
    const piped = await stdinText(brief !== undefined || Boolean(positional?.trim()) || reviewTargets > 0);
    const prompt = [brief, positional, piped].filter((part) => part?.trim()).join('\n\n');
    if (!prompt && (mode === 'new' || mode === 'resume')) throw new Error('Supply a prompt, --brief file, or piped stdin.');
    if (prompt && reviewTargets) throw new Error('Codex review accepts a review target or a custom prompt, not both.');
    const { env } = await detectProxy();
    const disabledMcps = options.withMcp ? [] : readConfiguredMcpServers(env);
    const args = codexArgs(options, cwd, mode, thread, Boolean(prompt), disabledMcps);
    const bin = override ? await probe(override, undefined, env) : (await findCodex({}, undefined, env)).selected;
    if (!bin) throw new Error('No usable Codex binary found. Run agy-codex doctor or agy-codex setup.');
    report.codexBin = bin.path;
    report.codexVersion = bin.version;
    if (!bin.version) throw new Error('Could not read the version of ' + bin.path);
    checkDistinct([output, stateFile, eventsLog], [bin.path]);
    report.resumed = mode === 'resume';
    report.outputPath = output ?? null;
    const events: Events = { threadId: mode === 'resume' ? thread ?? null : null, text: '', completed: false, failed: false };
    report.exitCode = await execute(bin.path, args, cwd, prompt, env, events, eventsLog, options.exitGraceMs);
    report.threadId = events.threadId;
    report.text = events.text;
    if (output && (events.text || report.exitCode === 0)) writeAtomic(output, events.text, managedFile(output)?.mode);
    if (stateFile && !options.review && report.exitCode === 0 && events.threadId) {
      const latest = loadState(stateFile);
      writeAtomic(stateFile, JSON.stringify({ ...latest.data, [cwd]: events.threadId }, null, 2) + '\n', latest.mode);
    }
    report.ok = report.exitCode === 0;
    report.status = report.ok ? 'completed' : 'failed';
  } catch (error) {
    report.exitCode ||= 1;
    process.stderr.write('agy-codex: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  }
  return report;
}
