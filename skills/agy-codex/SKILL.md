---
name: agy-codex
description: Delegate Antigravity engineering, operational loops, and multimodal analysis to Codex with agy-codex while retaining first-hand evidence for decisions. Choose model, reasoning effort, and Fast mode, resume or review threads, and route image generation or editing to CodexTask.
---

# Antigravity → Codex handoffs

Keep architecture, algorithms, product design, planning, experiment analysis and trade-offs, docs, plans, Markdown, and synthesis in Antigravity (AGY). Use `agy-codex run` for implementation, debugging, refactors, scripts, tests, builds, reviews, and all multi-step execution. For mixed work, write the plan in AGY, delegate using its path, then verify the result.

## Preserve AGY insight while cutting quota burn

**Read the decisive evidence yourself.** Use `read_file` on pivotal core files, key diffs, and metrics tables before making critical decisions. Aim for a focused 30K–80K context rather than 200K+ of tool-output noise; a second-hand summary is not a substitute for direct inspection.

**Two stages for investigations and experiments:**

1. **Gather (Codex):** Run the broad log/code sweep or SSH/training/eval loop. Return an evidence brief with `file:line` pointers, key metric tables or short excerpts, and artifact paths so AGY can verify them.
2. **Decide (AGY):** Read the 2–4 pivotal files, diff hunks, or metric tables first-hand, then interpret results and choose the next step.

Resume the Codex thread with only the delta to execute the next iteration; repeat the evidence handoff as needed.

**Offload by category on Turn 1:** Use `agy-codex run` immediately for any ADB/device ops (pull, install, flash), SSH/SCP/rsync or remote-server ops (including GPU training/evals), source-code/script edits, or build/package/test/debug loop—even if it looks like 1–2 commands. Apart from initiating delegation, keep AGY’s `run_command` to 1–3 local read-only lookups per turn (`git status`, `ls`, `git diff --stat`). Delegate broad code/log sweeps and retries as a whole.

The optional `agy-codex guard` PreToolUse hook is installed by default; it blocks recognized execution categories, direct code edits, and a fourth non-delegation shell call per turn. It doesn’t block `read_file` or normal docs/artifact writes. If it denies a call, hand off the remaining work and request a pointer-backed evidence brief.

Never substitute `invoke_subagent(self)` or AGY coding subagents for Codex engineering, debugging, or shell loops. Use AGY subagents only for `browser` or lightweight doc/web `research`.

## Model, Reasoning Effort & Fast Mode Selection Matrix

| Tier | Typical work | Default flags |
| --- | --- | --- |
| **T1 Routine Execution** | Single-file edits, short scripts, lint/format fixes, focused unit tests, routine builds/packaging, ADB/device installs, quick status/log checks | `--model gpt-6.2-sol --reasoning medium --fast` |
| **T2 Standard / Multi-step Execution** | Multi-file features, refactors, CI/build fixes, routine reviews, multi-step log forensics, demo/device troubleshooting, remote SSH/server GPU training and eval runs | `--model gpt-6.2-sol --reasoning high --fast`; use `--no-fast` for unattended or long loops, including background training/eval and log watching |
| **T3 Deep Reasoning / Multimodal & Algorithm Work** | Video/audio/sensor analysis, 3D/geometry/SLAM/calibration, ML/DL architecture and training-recipe optimization, complex root-cause diagnosis, cross-module architecture refactors | `--model gpt-6.3-astra --reasoning medium --no-fast`; raise to `high` for the hardest optimization or critical verification. Use Fast only when the user explicitly requests urgent priority. |

**Fast-mode decision factors:**

- **Base usage multiplier:** Fast offers about 2× speed at increased usage; it is often worthwhile on `sol` and more expensive on `astra`.
- **Waiting:** Prefer Fast for foreground interactive waiting, not unattended background work.
- **Loop length:** Avoid Fast on heavy loops with 20+ tool calls or steadily growing context.
- **Cache:** Short, hot-cache resume deltas benefit more than cold multimodal or large-context ingestion.
- **Urgency:** Respect the user's urgency and explicit speed choice.

**Override & fallback:** User-specified model, effort, and speed always win. Set speed with just one of `--fast` (priority), `--no-fast` (default), or `--service-tier TIER`. Omit all three to inherit the Codex config. If a recommended model is unavailable or retired, omit `--model` to inherit `~/.codex/config.toml` and suggest `agy-codex doctor` / `agy-codex upgrade`. If the user explicitly chose the unavailable model, report the issue before changing it.

## Handoff Brief (150–350 tokens)

Write a short UTF-8 brief in the task's scratch/artifact directory:

1. Goal, non-goals, and the user's decisions or constraints.
2. Paths and line ranges for the plan, source, and inputs. Send pointers, not file dumps or transcripts.
3. Acceptance criteria and exact verification commands.
4. Return contract: status, changed files, executed checks with results, and blockers. For investigations, request the pointer-backed evidence brief, not raw logs.

## Multimodal: video, audio, and sensor analysis

Route video, audio/speech, and synchronized sensor+media analysis (e.g. IMU + air mics + VPU + synchronized camera video or phone audio) to **T3**: `--model gpt-6.3-astra --reasoning medium --no-fast`.
Use `--reasoning high --no-fast` for hard-negative root-cause diagnosis, feature/architecture optimization, or critical QA.

`agy-codex run` and `codex exec` accept only image attachments via `-i <image>`; neither has `--video` or `--audio` flags.
In the Handoff Brief, give source paths, sync offsets or markers, and time ranges of interest. Instruct Codex to use `ffmpeg` and Python in the workspace to extract timestamped keyframes/contact sheets and generate time-aligned waveform, spectrogram, and sensor plots on a shared timeline.
Use `view_image` to inspect the original-resolution keyframes and plots for evidence; use contact sheets to find intervals, not to judge fine detail.

For speech or direct acoustic listening (e.g. phone narration or single-channel mic/VPU clips), check `codex-task text --help` and prefer `codex-task text -a AUDIO --model gpt-6.3-astra "PROMPT"` only if the installed CLI supports `-a/--audio` and sending the clip is permitted.
Otherwise, transcribe and align speech locally (e.g. Whisper/ASR) alongside spectrogram plots; use aligned waveforms and spectrograms for non-speech audio.

## Execute, resume, fork, and review

Add the flags selected above to the appropriate command:

```sh
agy-codex run --cwd WORKSPACE --brief BRIEF.md --thread-state THREADS.json -o RESULT.md --json
agy-codex run --cwd WORKSPACE --brief DELTA.md --thread-state THREADS.json -o RESULT.md --json
agy-codex run --cwd WORKSPACE --resume THREAD_ID --brief DELTA.md -o RESULT.md
agy-codex run --cwd WORKSPACE --fork THREAD_ID --brief BRANCH.md -o BRANCH_RESULT.md
agy-codex run --cwd WORKSPACE --review --uncommitted -o REVIEW.md
```

Keep state and output in the artifact directory. The second command reuses the saved workspace thread; send only the delta. The wrapper reports the Codex `thread_id` as `threadId` in JSON. Use `--new` for unrelated work, or `--base BRANCH` / `--commit SHA` instead of `--uncommitted` for scoped review. Attach visual inputs with `-i IMAGE`; use `--events-log` only when debugging, as it may capture sensitive task content. Choose the narrowest sandbox that fits.

Read the final artifact first. For substantial edits, inspect `git status --short` and `git diff --stat`; confirm executed checks before claiming success. Resume with a targeted delta when there is a fixable failure.

### Raw Codex fallback

If the wrapper is missing, compare `codex --version` with the Desktop CLI version where available. On macOS the bundle is `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`. Use the newest usable binary:

```sh
codex exec -C WORKSPACE -s workspace-write --json -o RESULT.md - < BRIEF.md
codex exec -C WORKSPACE -s workspace-write resume --json -o RESULT.md THREAD_ID - < DELTA.md
```

Capture `thread_id` from the `thread.started` JSONL event. If needed, pass `--model MODEL`, `-c 'model_reasoning_effort="EFFORT"'` and `-c 'service_tier="priority"'` (or `"default"` for no Fast). Check the selected CLI's help for fork/review support. Use `--skip-git-repo-check` only for an intended non-Git workspace. Set `HTTP_PROXY` / `HTTPS_PROXY` and lowercase equivalents if required; the wrapper does this automatically when OS proxy settings are available and the variables are unset.

If no Codex binary is usable, keep AGY-side planning and targeted reads moving, but report delegated execution as blocked and suggest `agy-codex setup` or `npm install -g @openai/codex codex-task`. Run `agy-codex doctor` on demand for missing tools or model/effort/version mismatches, and `agy-codex upgrade` when requested or an update is needed. Never run these at session startup. Desktop and the bundled SDK are separate from the npm CLIs.

## Image generation and editing

Prefer `codex-task image` for text-to-image and image-to-image. Use Antigravity's image generator only if CodexTask is unavailable.

```sh
codex-task image "PROMPT" -o OUTPUT --model MODEL --reasoning EFFORT --image-model IMAGE_MODEL
codex-task image "EDIT" -i REFERENCE.png -o OUTPUT --model MODEL --reasoning EFFORT --image-model IMAGE_MODEL
```

Omit optional model flags unless requested. Pass `--model`, `--reasoning`, and `--image-model` through unchanged on v0.2.18+; check `codex-task image --help` for supported values and consult the installed `codex-task` skill for details. Use repeated `-i` for multiple references and `-f` for a long prompt. Report artifact paths and the effective model when available. Ask before changing an unsupported user-selected combination or overwriting an existing output.
