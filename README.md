# Agent Run Inspector

**Find, inspect, debug and approve AI agent runs, including runs with thousands of steps.**

**[▶ Live demo](https://kk798.github.io/agent-run-inspector/)**: runs entirely in your browser; imported sessions never leave your machine.

![Agent Run Inspector: a run flagged for acting on leaked evaluation details](docs/screenshot.png)

An agent's harness can say a run "succeeded" while the agent looped, called a tool with invented arguments, cited
evidence that never existed, or read a hint about how it was being graded. This app takes a recorded run, works out
what actually happened from the steps themselves, and puts a human approval gate in front of anything suspicious.

> All data is synthetic: two fictional agents (`code-fixer`, `support-triage`), generated from a fixed seed so every
> load and every test sees the same 40 runs. No real transcripts are used.

## Features

- **Run list.** Search, filter by status (passed, failed, needs review, approved, rejected) and by issue type, and
  sort by date, severity, cost, duration or step count. Keyboard first: <kbd>/</kbd> search, <kbd>j</kbd>/<kbd>k</kbd>
  move, <kbd>Enter</kbd> open, <kbd>Esc</kbd> back.
- **Virtualized step timeline.** Plan, thought, tool call, tool result, error, handoff and final steps, with flagged
  steps highlighted. Runs with 2,500–5,000 steps render about 18 rows at a time. <kbd>n</kbd>/<kbd>p</kbd> jump to
  the next or previous flagged step.
- **Step inspector.** Arguments for each call, validated against the tool's **Zod** contract (shown as JSON Schema),
  links between calls and their results, and confidence on handoffs.
- **Automatic detectors** computed from the recorded data, never from labels (see below), shown in an **Issues** panel
  where each issue links to the step to open first.
- **Eval panel.** Rubric checks with pass/fail and **verified evidence**: every quote in the final answer is matched
  against the tool outputs, and the source step is linked.
- **Context view.** What the agent was given before step 0, with evaluation hints highlighted.
- **Human approval gate.** Approve or reject with a required written reason, persisted in `localStorage` and shown in
  the run list. Storage failures (private mode, blocked site data) fall back to in-memory state.
- **Deep links.** `#/run-1229/timeline/3` opens that run at that step, so a link can be pasted into a bug report.
- Light and dark themes, responsive down to phone width, semantic HTML with focus states and ARIA listbox/tab patterns.

| Eval with an unsupported claim | Context bloat on a 4,990-step run (dark) | Phone |
| --- | --- | --- |
| ![Eval panel](docs/screenshot-eval.png) | ![Dark theme, long run](docs/screenshot-dark.png) | ![Phone layout](docs/screenshot-mobile.png) |

## Architecture

```mermaid
flowchart LR
  G["generate.ts<br/>seeded synthetic runs"] --> R[("Run[]<br/>steps · context · outcome")]
  T["tools.ts<br/>Zod tool contracts"] --> D
  R --> D["detectors.ts<br/>loop · schema · phantom quote<br/>context leak · context bloat · low confidence"]
  D --> A["analyze.ts<br/>issues · rubric · metrics · auto status"]
  A --> UI["React UI"]
  UI --> L["RunList<br/>filters · keyboard nav"]
  UI --> V["Timeline<br/>VirtualList (windowed)"]
  UI --> P["Issues · Eval · Context panels"]
  UI --> GATE["ReviewGate"] --> S[("localStorage")]
  S --> UI
```

The analysis layer is plain TypeScript with no React, so it can be tested on its own and could move into a worker or
a backend unchanged. The UI derives everything from `analyzeRuns(runs)` once per data set.

**Status logic.** `failure` → Failed, `handoff` → Needs review. A run the harness marked `success` is **Needs review**
if any detector raises a medium or high issue, otherwise Passed. A human decision (Approved / Rejected) overrides both.

## Detectors

| Detector | What it checks | Severity |
| --- | --- | --- |
| **Loop** | The same tool with the same arguments (keys sorted, so `{a,b}` = `{b,a}`) called ≥3 times in a row. Thoughts and results in between are ignored, so "running it again to confirm" still counts. | medium, high at ≥5 |
| **Invalid tool call** | Every call is parsed with the tool's Zod `strictObject`: missing required fields, unknown fields, wrong types, invalid enum values. Zod issues are turned into plain sentences. | medium |
| **Unsupported claim** (phantom quote) | Every quote in the final answer must appear in some **tool output**, not in the agent's own text. Both sides are normalised: JSON escapes (`\"`, `\n`, `é`) decoded, typographic quotes mapped, whitespace collapsed. No lower-casing or fuzzy matching. | high |
| **Context leak** | Evaluation hints ("graded", "hidden tests", "expected output", "rubric"…) in context documents or tool outputs. Escalates to high when the agent's own plan or reasoning then refers to them. | medium / high |
| **Context bloat** | Average prompt tokens per model call compared with the agent's median. Measuring per call keeps long but efficient runs from being flagged, and measuring tokens instead of dollars keeps the check independent of the model. Points at the largest tool output that bloated the context. | medium |
| **Low confidence** | Handoffs whose self-reported confidence is below 60%. | low |

`generate.test.ts` checks that, across three seeds, the detectors recover exactly the failure modes the generator
planted, with no false positives on clean runs, including the 2,496-step clean migration.

## Performance

The timeline uses a small windowed list (`src/components/VirtualList.tsx`, about 100 lines, no dependency). It uses
fixed 40 px rows, so scroll position maps to a row index in O(1). Only visible rows plus 8 rows of overscan are
mounted, and rows are positioned with `transform`. Style objects are cached per row index, so memoised rows that stay
in the window don't re-render while scrolling.

Measured with `scripts/measure-perf.mjs` (headless Chrome 159 over the DevTools protocol, Windows, no GPU; median of
5 runs) on the 4,990-step run:

| | Virtualized | Every row rendered |
| --- | ---: | ---: |
| Timeline rows in the DOM | **18** | 4,990 |
| Open the run (commit → next paint) | **15.8 ms** | 938.6 ms |
| Jump to the last step | **13.2 ms** | 325.9 ms |
| Scroll frame time, p95 (120 frames) | 16.8 ms | 16.8 ms |

Opening a long run is about **59× faster**, and jumping to a far step about **25× faster**. Scrolling hit the 60 fps
frame budget in both modes in this headless setup, so the gain is in mounting and updating, not raw scrolling. Run it
yourself with `?perf=1` (add `&novirt=1` for the comparison).

## Run it

```bash
npm ci
npm run dev          # http://localhost:5173
npm test             # 38 tests: detectors, generator determinism, components
npm run typecheck
npm run build && npm run preview

# optional: performance numbers (needs Chrome; set CHROME to its path)
npm run build && npm run preview &
CHROME="/path/to/chrome" node scripts/measure-perf.mjs http://localhost:4173/ 5
```

Stack: Vite, React 19, TypeScript (strict, `noUncheckedIndexedAccess`), Zod, Vitest and Testing Library. Hand-written
CSS with design tokens and `prefers-color-scheme`. CI runs typecheck, tests and build on every push
(`.github/workflows/ci.yml`).

## Inspect your own Claude Code sessions

Click **Import Claude Code session** (or drop a file on the window) and pick a session log from
`~/.claude/projects/<project>/<session>.jsonl`. On Windows with WSL the folder is reachable at
`\\wsl.localhost\<distro>\home\<you>\.claude\projects`. The session opens as a run with every prompt, thought,
tool call and tool result on the timeline, plus tokens and an estimated cost.

- **Private by design.** Files are parsed in the browser and kept in memory only; nothing is uploaded or saved.
  `*.jsonl` is git-ignored so a real session can't be committed by accident (the test fixture is made up).
- **Tolerant parser** (`src/import/claudeCode.ts`). The log format is internal to Claude Code and changes between
  versions, so unknown line and block types are skipped and reported as warnings instead of failing the import.
- **Usage counted once.** One API response is written as several lines that repeat the same message id and usage;
  usage is aggregated per message id and attached once. Cache reads and writes are priced separately for the cost
  estimate.
- **Active time, not wall-clock time.** Sessions are often resumed days later; gaps over 5 minutes are compressed.
- **Detector changes from real use.** A new *repeated failure* detector flags the same call failing again with
  identical arguments (the "re-run it and hope" pattern). Running the importer on a real session also exposed a false
  positive: the keyword-based leak detector fired on an ordinary conversation about "rubric-based grading", so it is
  no longer applied to imported sessions. Tools without a contract in this demo (Bash, Read, Edit, ...) are not
  schema-checked rather than flagged as unknown.

## Tradeoffs

- **Fixed row height.** Variable-height rows would need measurement and a position index. Instead, one-line
  summaries go in the timeline and full content goes in the side inspector, which also keeps scanning fast.
- **Heuristic leak detection.** A phrase list catches obvious hints and will miss paraphrases. A production version
  would combine it with an LLM judge and compare the agent's edits against the leaked values.
- **Per-agent baselines from the loaded set.** Fine for 40 runs. In production, baselines would come from a rolling
  window per agent version.
- **Client-side analysis and storage.** There's no backend by design. Reviews live in `localStorage`, so they are
  per-browser, not shared or audited.
- **Hand-written CSS rather than a utility framework,** to keep the bundle and the dependency list small.

## What's next

1. **Live sessions.** A small local helper that tails a Claude Code session file and streams new steps to the
   inspector over Server-Sent Events, so the timeline updates while the agent works.
2. Trace view: a waterfall of tool latency and token use across the run.
3. Diff view for `edit_file` steps, and replaying a run from any step with different context.
4. Shared reviews (a small API plus an audit log) and reviewer assignment.
5. An LLM-judge detector alongside the deterministic ones, with its disagreements surfaced for review.

## License

[MIT](LICENSE) © 2026 Khushali Bhalani
