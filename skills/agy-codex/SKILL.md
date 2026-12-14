---
name: agy-codex
description: Delegate Antigravity engineering and multimodal analysis to Codex with agy-codex, choose model, reasoning effort and Fast mode, resume or review threads, and route image generation or editing to CodexTask.
---

# Antigravity → Codex handoffs

Keep writing, design, brainstorming, requirements, planning, final synthesis, and light read-only lookups in Antigravity. Use `agy-codex run` for implementation, debugging, refactors, scripts, tests, builds, and code review. For mixed work, write the plan in Antigravity (e.g. `implementation_plan.md`), delegate using its path, then verify the result.

## Model, Reasoning Effort & Fast Mode Selection Matrix

| Tier | Typical work | Default flags |
| --- | --- | --- |
| **T1 Simple Execution** | Single-file edits, short scripts, config/README changes, lint/format fixes, focused unit tests | `--model gpt-6.2-sol --reasoning medium --fast` |
| **T2 Standard / Multi-file Execution** | Multi-file features, standard refactors, bug debugging, CI/build fixes, routine reviews, desktop/mobile updates | `--model gpt-6.2-sol --reasoning high --fast`; use `--no-fast` for unattended work or expected 20+ tool calls / large-context loops |
| **T3 High-Complexity / Deep Reasoning / Multimodal & Algorithm Work** | Video or multi-frame analysis, audio/speech, synchronized sensor and media analysis (IMU, mic array, VPU, camera/phone recordings), 3D modeling/geometry/SLAM/calibration/visualization, ML/DL architecture and training optimization, tricky concurrency or root-cause debugging, cross-module architecture refactors | `--model gpt-6.3-astra --reasoning medium --no-fast`; raise to `high` for the hardest optimization or critical verification. Use Fast only when the user explicitly requests urgent priority. |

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
4. Return contract: status, changed files, executed checks with results, and blockers.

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

If no Codex binary is usable, work in Antigravity and suggest `agy-codex setup` or `npm install -g @openai/codex codex-task`. Run `agy-codex doctor` on demand for missing tools or model/effort/version mismatches, and `agy-codex upgrade` when requested or an update is needed. Do not check for updates at session startup. Desktop and the bundled SDK are separate from the npm CLIs.

## Image generation and editing

Prefer `codex-task image` for text-to-image and image-to-image. Use Antigravity's image generator only if CodexTask is unavailable.

```sh
codex-task image "PROMPT" -o OUTPUT --model MODEL --reasoning EFFORT --image-model IMAGE_MODEL
codex-task image "EDIT" -i REFERENCE.png -o OUTPUT --model MODEL --reasoning EFFORT --image-model IMAGE_MODEL
```

Omit optional model flags unless requested. Pass `--model`, `--reasoning`, and `--image-model` through unchanged on v0.2.18+; check `codex-task image --help` for supported values and consult the installed `codex-task` skill for details. Use repeated `-i` for multiple references and `-f` for a long prompt. Report artifact paths and the effective model when available. Ask before changing an unsupported user-selected combination or overwriting an existing output.
