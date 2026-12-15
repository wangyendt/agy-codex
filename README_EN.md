# agy-codex

[简体中文](README.md) · [MIT License](LICENSE)

Antigravity (AGY) owns architecture, algorithm and product design, planning, experiment analysis and trade-offs, and writing and synthesis. It reads decisive evidence first-hand. Codex handles implementation, debugging, tests, review, and multi-step operations. `agy-codex` installs compact routing rules and a companion skill and gives each workspace a resumable Codex handoff. Image generation and editing route to `codex-task image` when available. No startup hooks or background services are installed.

## Quick start

Use Node.js 20 or later on macOS, Ubuntu/Linux, or Windows (PowerShell or CMD). The commands are the same on all three platforms:

```sh
npm install -g agy-codex
agy-codex setup
agy-codex doctor
```

Before the first npm release, clone this repository and run `npm ci`, `npm run build`, and `npm install -g .` from the clone instead. On Windows, use `npm.cmd` and `agy-codex.cmd` if PowerShell blocks the corresponding `.ps1` shims.

`setup` offers to install missing `@openai/codex` and `codex-task` in an interactive terminal. Use `--yes` or `--install-deps` to opt in without prompting, or `--no-install-deps` to configure files only. Non-interactive sessions without opt-in get an install command, not a silent install. Sign in with `codex login` if needed; `doctor` reports the local auth file and known token expiry, not whether the server still accepts the token.

## Delegate a task

On Turn 1, use `agy-codex run` for any ADB/device operation (pull, install, flash), SSH/SCP/rsync or other remote-server operation, source-code or script edit, or build/package/test/debug loop—even if it looks like one or two commands. Apart from the handoff itself, reserve AGY’s `run_command` for 1–3 local read-only lookups, such as `git status`, `ls`, and `git diff --stat`. AGY owns docs, plans, Markdown, design, and synthesis, and uses `read_file` to inspect decisive evidence firsthand. Reserve AGY subagents for `browser` or lightweight doc/web `research`, not as substitutes for Codex.

For investigations or experiments, have Codex gather the evidence and return a short brief with `file:line` pointers, key metric tables, or excerpts. AGY reads the 2–4 pivotal source locations, diff hunks, or tables first-hand and decides what to do. Then resume the Codex thread with just the delta. See the [insight-preserving workflow](skills/agy-codex/SKILL.md#preserve-agy-insight-while-cutting-quota-burn).

Put your plan, pointers, and checks in a short UTF-8 handoff brief. Keep state and reports outside the worktree if you do not want Git to track them.

```sh
agy-codex run --cwd . --brief handoff.md --thread-state threads.json -o result.md --json
agy-codex run --cwd . --thread-state threads.json "Rerun only the failing test"
agy-codex run --cwd . --review --uncommitted
```

The first successful run saves the thread ID under the resolved workspace path. The second resumes it. Use `--new` for unrelated work, `--resume ID` to name a thread, or `--fork ID` to branch it. A review can target `--uncommitted`, `--base BRANCH`, or `--commit SHA`; omit these to give custom review instructions. Reviews and failed runs don't overwrite the saved conversation.

A prompt may come from an argument, `--brief`, or piped stdin; supplied inputs are combined in brief → argument → stdin order. `--events-log FILE` saves the raw event stream; it can contain sensitive task content. `--json` emits a compact result with status, thread ID, Codex binary/version, exit code, output path, and final text. Relative artifact paths are resolved from the caller's directory. The default sandbox is `workspace-write`; use `--sandbox read-only` for inspection-only tasks.

### Model, reasoning, and speed

The [companion skill](skills/agy-codex/SKILL.md#model-reasoning-effort--fast-mode-selection-matrix) supplies these defaults for delegated work:

- **T1:** Routine builds/packaging, ADB installs, and quick status/log checks: `gpt-6.2-sol` / `medium` / `--fast`.
- **T2:** Multi-step log forensics, demo/device troubleshooting, and remote SSH/GPU training and evals: `gpt-6.2-sol` / `high` / `--fast`. Use `--no-fast` for unattended or long loops, including background training, evals, and log monitoring.
- **T3:** Deep reasoning, 3D/SLAM, ML/DL architecture and training-recipe optimization, and complex root-cause diagnosis: `gpt-6.3-astra` / `medium` or `high` / `--no-fast`.

User overrides take precedence; omit `--model` to inherit the configured model if a recommended model is unavailable.

Video, audio/speech, and synchronized sensor and media analysis follow the [T3 multimodal workflow](skills/agy-codex/SKILL.md#multimodal-video-audio-and-sensor-analysis).

```sh
agy-codex run --brief handoff.md --model gpt-6.2-sol --reasoning medium --fast
agy-codex run --brief handoff.md --no-fast
agy-codex run --brief handoff.md --service-tier flex
```

`--fast` sets Codex `service_tier="priority"`; `--no-fast` sets `"default"` even if the config enables Fast. Without either flag or `--service-tier`, no tier override is sent. Use `--service-tier TIER` on its own; support for a tier depends on the CLI, provider, and model. A local loopback test with Codex CLI 0.177.4 confirmed that `fast` is a compatibility alias for `priority`, `default` clears priority, and `flex` passes through. It did not test live service availability.

## Manage configuration and updates

Run `doctor` and `upgrade` on demand, never at session startup.

| Command | What it does |
| --- | --- |
| `agy-codex setup --dry-run --json` | Preview the managed file changes and any dependency installation command. |
| `agy-codex doctor --offline --json` | Check local CLI, Desktop, SDK, auth, rules, skills, hooks, and proxy status without contacting npm. |
| `agy-codex upgrade --only codex,codex-task --dry-run` | Check npm versions and preview updates. Omit `--dry-run` to apply; use `--yes` to approve npm installs. Desktop and the bundled SDK are reported separately. |
| `agy-codex uninstall --sync-gemini-cli` | Remove managed routing, including its optional Gemini CLI mirror. Does not uninstall npm packages or delete user-authored rules. |

Setup and upgrade manage the routing block in `~/.gemini/config/AGENTS.md` and install `~/.gemini/config/skills/agy-codex/SKILL.md`. Keep custom rules outside the `agy-codex` markers. Setup strips the managed block from the old `config/rules/codex-delegation-protocol.md` and removes the file only if nothing but whitespace or frontmatter remains. Unmarked rules and custom text are preserved; doctor lists the legacy file only if it remains. Uninstall also removes any remaining legacy managed block and removes the companion skill only if it is an untouched managed copy. Setup and upgrade leave edited or unmanaged companion skills in place with a warning.

Setup and upgrade manage the `agy-codex-guard` `PreToolUse` entry in `~/.gemini/config/hooks.json` by default and preserve other entries. Use `--no-hook` to skip or remove the managed entry; uninstall removes that entry too. Doctor reports `managed`, `missing`, or `outdated`. The hook uses no network or subprocesses and allows calls on malformed input, errors, or when Codex is missing. Set `AGY_CODEX_BYPASS_GUARD=1` in the hook environment to bypass it temporarily. It catches recognized execution commands and direct code edits, and stops other local shell calls from the fourth call per turn. Delegation does not count toward the limit; documentation, artifact writes, and `read_file` stay available. This is a workflow circuit breaker, not a shell sandbox.

Use `--sync-gemini-cli` to mirror the routing block to `~/.gemini/GEMINI.md`. If available, the CodexTask skill is synced separately; `--no-sync-skill` skips only that optional copy, not the agy-codex skill. Uninstall does not touch the CodexTask skill. Use `--no-rules` or `--no-restart-service` to skip config refresh or service restart, respectively. A service is restarted only after a successful `codex-task` upgrade.

Run `agy-codex <command> --help` for all options, including custom home, npm registry/prefix, model, and binary overrides.

Linux Desktop detection includes the Ubuntu package's `/usr/lib/chatgpt/resources/codex`, resource directories under `/usr/lib/codex`, `/opt/ChatGPT`, `/opt/Codex` (including lowercase directory names), and `$XDG_DATA_HOME/chatgpt` or `$XDG_DATA_HOME/codex` (defaulting to `~/.local/share`). It also resolves symlinked `chatgpt` / `codex-desktop` launchers on PATH and looks for adjacent `resources/codex` or `resources/codex-cli/codex`, without launching the GUI. A missing executable bundled CLI still reports `missing`. The newer usable CLI wins; ties prefer the standalone CLI.

## Development and releases

```sh
npm ci
npm run verify
```

CI runs lint, typecheck, tests, build, package inspection, and installed-tarball smoke tests on all three operating systems. The publisher is disabled until the repository variable `AUTO_PUBLISH_NPM=true` is set. For a new npm package, an authorized maintainer must bootstrap the package first; then [configure npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub owner `wangyendt`, repository `agy-codex`, workflow `publish-npm.yml`, with permission to publish and no environment name. Once enabled, dispatch **Publish npm** on `main` for an unpublished version, or dispatch **Bump patch on main** if the current version already exists. The bump workflow needs permission to push to `main`; if branch protection prevents that, bump via PR and dispatch **Publish npm** manually after merge. No npm token or GitHub PAT is required for the OIDC workflow.
