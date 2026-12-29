# AI Reliability Architecture Implementation Plan

Reviewed 2026-12-28 at `8f1e4c5` plus the coached-turn work. Updated 2026-12-29: P0-1 to P0-5 are done. The findings describe the code as reviewed unless marked otherwise; each finished item has a **Status** line.

**How the brief was applied.** It was written for Python CLI apps that call AI providers. GoYomi is a browser game in plain JavaScript with no server, no CLI product, no secrets and no language model. KataGo runs on the player's device. The goals carry over; the tools don't:

| Brief | Here |
|---|---|
| Pydantic, config schema | Small hand-written validators for what's read from storage and files |
| AI provider failure, retries, circuit breaker | KataGo worker or network failure, falling back to the built-in engine |
| pytest, E2E | `node --test`, plus a browser test |
| ruff, mypy, bandit, pip-audit | ESLint, `tsc --checkJs`, `npm audit` |
| Prompt injection | Not applicable: there are no prompts |

**Evidence labels.** *Tested*: reproduced during this review, by running the module or breaking the running page. *Read*: concluded from the code only.

## Reliability Findings

### Summary

The engine layer is in good shape and shouldn't be rebuilt. The weak points are around it: saved data is trusted too much, and `app.js` and the page have no automated tests. (Fixed since: damaged saves and training memory are handled, and CI runs.)

### Already solid

- All tests pass (304 on 2026-12-29). The coached-turn tests, which use randomness, passed 30 repeat runs with no flakes.
- KataGo has a startup timeout (60 s), a stall watchdog (30 s) and a heartbeat. With the network file blocked, the page said so and the game carried on with the built-in engine (tested).
- A bad position ends one search, not the worker.
- SGF import gives specific errors for bad records and refuses illegal moves.
- The build refuses unsafe output folders, prepares everything in memory before replacing `dist/`, and stamps every file by content.
- `vendor/` and `nets/b6c96.bin` rebuild byte for byte from the locked dependencies and the source network (tested).
- `npm audit` reports 0 vulnerabilities. GitHub Actions are pinned to commits, and the build job is read-only.

### 1. Architecture and module boundaries

- There are no import cycles, and the build fails if one appears. Go and teaching logic is kept free of the DOM.
- `src/app.js` is the outlier: about 1,900 lines holding state, engine scheduling, persistence, rendering and controls. It can't be imported in node, so none of it is unit tested.
- The rule "grade, then maybe read one more move, then grade again" is written twice: `tryGrade` in `app.js` and `check` in `trainer.js`. If they drift apart, the coach could pass a move and then call it a mistake.
- Low-level code imports teaching code: `katago/search.js` and `engine-client.js` both import `coach.js`.

### 2. Contracts and validation

- SGF files: validated well.
- Saved settings: checked field by field in `app.js`, with no version number and no tests.
- Saved game: read by `src/save.js`, with tests (since P0-3).
- Training memory: every field that is read is checked (since P0-2).
- Worker messages: no shape checks. Both sides ship together, so the risk is low. Out-of-range moves are refused, but only by accident, with messages like "NaN is already taken".

### 3. Error handling

- A search returns `null` whether it was canceled, failed or given a bad position, so callers can't tell the player which.
- `backends.js` discards the reason each graphics backend failed.
- The main page had no handler for uncaught errors (added in P0-4).

### 4. Testing

Reported coverage is 96.8% of lines and 88.7% of branches. **That leaves out `app.js`, `view.js`, `sound.js` and `zzfx.js`**, which no test loads. The newest modules have the weakest branch coverage: on 2026-12-29, `panel.js` 57%, `trainer.js` 62%, `questions.js` 75% and `turn.js` 76%. No browser test is checked in; the ones used in development were temporary scripts, and they caught layout faults the unit tests could not.

### 5. Resilience

Good for KataGo. It was missing for the built-in engine (R4) and for exceptions in the page (R3); both are fixed. After KataGo fails, it stays off until the page is reloaded.

### 6. CI/CD

`pages.yml` tests and builds every pull request and push to `main`, and publishes to Pages when `PUBLISH_PAGES` is `true` (it is). `main` is protected: changes need a pull request with a passing `build` check, for administrators too. The local Claude hooks run tests, but only for edits made through Claude. There is no lint, type check, audit, coverage floor or job timeout. CI uses Node 22; local development uses Node 24.

### 7. Observability

Errors go to the browser console and are lost. There's no way for a player to hand over what happened. Remote telemetry isn't recommended: the game is private and works on its own, and should stay so.

### 8. Security

| Area | State |
|---|---|
| HTML injection | `innerHTML` is used widely, but only with the app's own text. SGF names and comments are never displayed. Showing them later would need escaping |
| Files | SGF is parsed in the page with no size limit. A 50 MB file froze the parser for about 1.7 s (tested) |
| Subprocesses | Only in developer tools, with argument lists and no shell |
| Secrets | None |
| Dependencies | Development only; the runtime copy is vendored |
| Content policy | None set |

### 9. Simplicity

The KataGo fallback chain (WebGPU, WebGL, WASM, plain JS, then the built-in engine) is deep but clear and mostly tested. Don't add another layer. The real complexity is the two dozen or so mutable variables at the top of `app.js` that must stay in step.

## Stability Risks

| ID | Risk | Evidence | Effect | State |
|---|---|---|---|---|
| R1 | One malformed training row stops the app from starting | Tested | The board appears but nothing works, on every reload, until storage is cleared. Unlikely, but the player can't fix it | Fixed (P0-2) |
| R2 | A save that can't be read is overwritten at once | Tested | The game is lost with no message | Fixed (P0-3) |
| R3 | An exception during the AI's move is silent | Tested | The page waits on "AI's move" with no explanation; only pressing **AI move** tries again | Fixed (P0-4) |
| R4 | A built-in engine worker that goes quiet is never noticed | Tested, 24 s | "Thinking" until the player takes back or starts a new game | Fixed (P0-5) |
| R5 | Two open tabs overwrite each other | Tested | One tab's training memory was lost. The saved game uses the same pattern (read) | Open (P1-7) |
| R6 | After 15 s without a read, a move is played unchecked and nothing says so | Read | The player may take silence as approval | Open (P1-3) |
| R7 | Broken code can reach `main` | Checked on GitHub | Nothing has to pass before code lands | Fixed (P0-1) |
| R8 | Coaching claims can drift from KataGo's view | Measured earlier | About 1 in 10 "in danger" or "can capture" claims were doubtful before a fix, and nothing checked in would catch a return | Open (P2-1) |

R1 and R6 come from the new coached-turn code. R2 to R4 were there before it. R5 is both.

## Missing Infrastructure

- **Gates:** lint, type check, coverage floor, audit
- **Testing:** browser tests, fault injection on the page, a coaching-accuracy check
- **Validation:** a versioned save format
- **Diagnostics:** a local error log the player can copy, reasons attached to failures
- **Release:** a written rollback, a check of the live site after deploying

## Implementation Roadmap

What's left of P0: the browser tests (P0-6) that lock in P0-2 to P0-5.

### P0 – Critical Reliability Work

#### P0-1: Commit the current work and turn the gate on

**Status:** Done 2026-12-29. This fork publishes its own site, and the links in `index.html` point to it. `main` needs a pull request and a passing `build` check, with no approval required, and the rule covers administrators.

**Problem:** Code could reach `main` without passing CI (R7).

**Recommendation:** Make passing CI a condition of merging.

**Implementation:**
1. Commit to a branch and open a pull request.
2. Enable workflows in the fork's Actions tab.
3. Protect `main`: require a pull request and the `build` check.
4. Decide whether this fork publishes a site. If not, make the `deploy` job conditional, or it will fail on every push. If so, enable Pages and change the canonical and social links in `index.html`, which point to the original project.

**Affected files:** `.github/workflows/pages.yml`, `index.html`, GitHub settings

**Done when:** a pull request with a failing test can't be merged.

#### P0-2: Validate training memory completely

**Status:** Done 2026-12-28, with tests. `depth` isn't checked because nothing reads it. The fallback in `trainer.js` wasn't added: bad rows no longer reach it.

**Problem:** A malformed row stops the app from starting (R1).

**Recommendation:** Check every field that is read, drop bad rows, and never let memory block play.

**Implementation:** Extend `isRow` to check `depth`, `at`, `first`, `played`, `missed` and each `{ step, result }`. In `trainer.js`, fall back to normal question weights if reading memory throws. Test each malformed shape.

**Affected files:** `src/training.js`, `src/trainer.js`, `test/trainer.test.js`

**Done when:** the page starts and plays with `[{"id":"a|1","game":"a","answers":[null]}]` stored.

#### P0-3: Never overwrite a save that couldn't be read

**Status:** Done 2026-12-29. The copy is offered in Settings until the player deletes it. If the copy can't be stored, nothing is saved over the original. Unit tested, and checked in a browser by hand-run script.

**Problem:** `load()` fails, a new game starts, and `save()` replaces the old data (R2).

**Recommendation:** Set the unreadable save aside, tell the player, and keep valid settings.

**Implementation:** On failure, copy the raw text to `goYomi.v1.unreadable` before anything is saved. Show a message with a way to download it. Load settings and game separately, so one can fail without the other.

**Affected files:** `src/app.js`, new `src/save.js`, `index.html`, new `test/save.test.js`

**Done when:** a save with an illegal move is still recoverable after the page has loaded and a move has been played.

#### P0-4: Catch and show unexpected errors

**Status:** Done 2026-12-29, except recording the error, which waits for P1-4 (it goes to the console). An engine that gives no answer is handled the same way. Checked in a browser by hand-run script; no checked-in test until P0-6.

**Problem:** An exception while the AI is moving leaves the game waiting silently (R3).

**Recommendation:** Handle errors where the work starts, with a last-resort handler for the page.

**Implementation:** Wrap `aiMove` so a failure clears `aiNode`, retries once with the built-in engine, then shows a message with a retry. Add `error` and `unhandledrejection` listeners that record the error (P1-4) and show one plain message. Don't hide errors by catching them everywhere.

**Affected files:** `src/app.js`

**Done when:** an injected error during the AI's move leads to a move or a visible message.

#### P0-5: Give the built-in engine a watchdog

**Status:** Done 2026-12-29, with tests. The worker sends a heartbeat every 2 s while searching; 30 s of silence (60 s while it loads) counts as failure.

**Problem:** `Engine` waits forever for a silent worker (R4). It is the fallback, so nothing is behind it.

**Recommendation:** Apply the KataGo watchdog idea to `Engine`.

**Implementation:** If nothing is heard for a set time beyond `maxTime`, use the existing failure path: end the worker, return `null`, report it. The worker already restarts on the next search. Coach reads that send no progress need either a heartbeat or a limit based on `maxTime`.

**Affected files:** `src/engine-client.js`, `src/engine-worker.js`, `test/engine-client.test.js`

**Done when:** a worker that never answers settles its search, and a slow one that does answer isn't cut off.

#### P0-6: Add browser tests for the critical paths

**Problem:** `app.js` and the page have no automated tests.

**Recommendation:** Add a small Playwright suite and run it in CI against the built `dist/`.

**Implementation:** Cover these flows and keep the suite short:
1. Start, play a move, get the AI's reply.
2. Answer a question; a mistake is challenged; play it anyway.
3. Take back, reload, and the game is still there.
4. Pass twice, count, see the review.
5. KataGo blocked: the game continues with the built-in engine.
6. The P0-2, P0-3 and P0-4 failures.
7. Nothing overflows or overlaps at phone, tablet and desktop sizes.

CI machines have no GPU, so use a low coach depth and wait on game state, not on fixed times.

**Affected files:** new `e2e/`, `package.json`, `.github/workflows/pages.yml`

**Done when:** the suite runs on every pull request, and reverting any P0 fix makes it fail.

### P1 – Stability Improvements

#### P1-1: One module for the save format

**Status:** Started 2026-12-29: `src/save.js` reads the saved game. Still in `app.js`: checking the settings and writing the save. No version yet.

**Problem:** Part of the save format is still in `app.js`, with no version.

**Recommendation:** Move it to a pure module with an explicit version.

**Implementation:** Move the settings checks and the writing into `src/save.js`. Include `version`, migrations for older saves, and sample saves of each version as fixtures.

**Affected files:** `src/save.js`, `src/app.js`, `test/save.test.js`, `test/fixtures/`

#### P1-2: One implementation of grading

**Problem:** The grading sequence exists twice.

**Recommendation:** Share it, so the check before a move always agrees with the grade after it.

**Implementation:** Add `gradeWithReads(before, move, readAfter)` to `coach.js`, returning `{ grade }` or `{ need: move }`. Use it in both places.

**Affected files:** `src/coach.js`, `src/app.js`, `src/trainer.js`, `test/coach.test.js`

#### P1-3: Say when a move wasn't checked

**Problem:** After 15 s a move is played unchecked and nothing says so (R6).

**Recommendation:** Add a short note to that move: "I couldn't check this one in time."

**Implementation:** Use the existing `notes` map when the check times out. Don't show the note when the player chose **Play it now**.

**Affected files:** `src/trainer.js`, `src/turn.js`, `test/trainer.test.js`

#### P1-4: Failure reasons and a local diagnostic log

**Problem:** Failures lose their cause, and a player can't report them.

**Recommendation:** Use a small set of failure kinds and keep recent events in memory. Nothing leaves the device.

**Implementation:** Add `src/diagnostics.js`, a ring of about 200 entries: `{ time, level, area, kind, message }`. Suggested kinds are `canceled`, `stalled`, `crashed`, `bad-position`, `load-failed` and `storage`. Record engine changes, backend failures, slow reads and caught errors. Have `chooseBackend` report why each backend failed. Add **Copy diagnostics** in Settings, including version, browser and backend. Leave moves out unless the player adds them.

**Affected files:** new `src/diagnostics.js`, `src/engine-client.js`, `src/katago/backends.js`, `src/katago-worker.js`, `src/app.js`, `index.html`

#### P1-5: Lint and type checks

**Problem:** Typos and shape mistakes are found only when that line runs.

**Recommendation:** Add ESLint, plus TypeScript's checker on JavaScript with JSDoc types. Don't convert to TypeScript: the build relies on plain modules.

**Implementation:** Start ESLint with correctness rules only. Turn on `checkJs` file by file, beginning with `turn.js`, `training.js`, `questions.js`, `trainer.js` and `save.js`. Describe the shared shapes once: read results, grade, question, training row. Skip a mass reformat.

**Affected files:** new `eslint.config.js`, new `tsconfig.json`, `package.json`, listed modules

#### P1-6: Strengthen CI

**Problem:** CI checks only tests and the build, and a hang could run for hours.

**Recommendation:** Add cheap checks and limits.

**Implementation:**
- `timeout-minutes` on each job
- lint, type check, `npm audit --audit-level=high`
- a coverage floor just under today's level; require the coached-turn modules to reach 85% of branches
- rebuild `vendor/` and `nets/b6c96.bin`, and fail if they differ
- test on Node 22 and 24, and state the supported range in `package.json`
- Dependabot for npm and Actions

**Affected files:** `.github/workflows/pages.yml`, new `.github/dependabot.yml`, `package.json`, `tools/vendor-tf.js` (an output option)

#### P1-7: Protect data across tabs

**Problem:** The last tab to save wins (R5).

**Recommendation:** Merge training memory, and warn about the game.

**Implementation:** Before writing training rows, re-read and merge by `id`. Listen for the `storage` event and tell the player when another tab has changed the game. Clearing memory must clear it in both tabs.

**Affected files:** `src/training.js`, `src/app.js`, `test/trainer.test.js`

#### P1-8: Let KataGo recover

**Problem:** A brief network or GPU fault disables KataGo until the page is reloaded.

**Recommendation:** One automatic retry for a failed download, and a **Try KataGo again** button for everything else. No endless retries.

**Implementation:** Retry the network file once after a short wait, within the existing startup limit. The button builds a new `KataWorker`. Grades must still never mix reads from two engines, so go through `useCoachEngine()`.

**Affected files:** `src/katago-worker.js`, `src/app.js`, `test/katago-worker.test.js`

#### P1-9: Split `app.js` along its existing seams

**Problem:** Size and shared state make every change risky.

**Recommendation:** Move out one part at a time, after P0-6 is in place. Don't rewrite it.

**Implementation:** Take the save format first (P1-1), then coach scheduling (`coachQueue`, `scheduleCoach`, `storeAfter`) into `src/coach-queue.js`, given its engines and game the way `trainer.js` is. Then the panels' HTML, following `panel.js`. Stop when what's left is mostly wiring.

**Affected files:** `src/app.js`, new `src/coach-queue.js`, `src/panel.js`, new tests

### P2 – Long-term Hardening

#### P2-1: Check coaching accuracy regularly

**Problem:** Wrong advice harms a learner more than a crash, and nothing checked in measures it (R8).

**Recommendation:** Keep the comparison with KataGo as a tool with pass limits.

**Implementation:** Add `tools/claims-audit.js`: self-play positions from a fixed seed, reporting how often danger and capture claims disagree with a deeper read. Use a deeper read than the coach's own, or the result is circular. Run it before releases that change `questions.js`, `challenge.js`, `explain.js` or the network.

**Affected files:** new `tools/claims-audit.js`, `CLAUDE.md`

#### P2-2: Make games repeatable

**Problem:** The AI's choices and the coach's questions are random, so a reported problem can't be replayed.

**Recommendation:** Use one seed per game.

**Implementation:** Store a seed with the game and pass its generator to `chooseKataMove`, `chooseMove` and `pickQuestions`, which already accept one. GPU results and time limits can still vary slightly, so promise the same choices for the same reads and nothing more.

**Affected files:** `src/app.js`, `src/save.js`, `src/diagnostics.js`

#### P2-3: Check inputs at the edges

**Problem:** SGF has no size limit, and worker positions are validated by accident.

**Recommendation:** Refuse early, with a clear message.

**Implementation:** Refuse SGF files over 1 MB before reading them. In `buildPosition`, check that moves and colors are valid before using them.

**Affected files:** `src/app.js`, `src/recipe.js`, `test/engine-client.test.js`

#### P2-4: Add a content security policy

**Problem:** Nothing limits the damage if unsafe HTML ever gets in.

**Recommendation:** Allow only the site's own files.

**Implementation:** Have the build write a policy tag that permits its one inline script by hash, plus workers and WebAssembly. Test it on Pages and itch.io, with every backend, before keeping it.

**Affected files:** `tools/build.js`, `test/build.test.js`

#### P2-5: Tidy the lowest layer

**Problem:** Engine code depends on teaching code.

**Recommendation:** Move `effort` and `PLAYOUTS_PER_VISIT` to `src/effort.js`, and move whatever `katago/search.js` takes from `coach.js` below both.

**Affected files:** `src/coach.js`, `src/engine-client.js`, `src/katago/search.js`

#### P2-6: Check and roll back releases

**Problem:** Nothing confirms that a deployed site works, and undoing a release isn't written down.

**Recommendation:** Test the live page after deploying and document the way back.

**Implementation:** After `deploy`, check that `version.json` matches the build, then run the first browser test against the live address. To roll back, revert the commit on `main`, which redeploys the previous code. An older version must also be able to open newer saves, so test that when the format changes.

**Affected files:** `.github/workflows/pages.yml`, `README.md`

## Production Readiness Checklist

State on 2026-12-29. Copy the list into each release's pull request.

- [x] All unit tests pass
- [x] The build succeeds
- [x] No known dependency vulnerabilities
- [x] Vendored files match their sources
- [ ] CI ran on the exact commit being released (it does on every push to `main`; check the run)
- [ ] Browser tests pass on the built page (P0-6)
- [ ] Lint and type checks pass (P1-5)
- [ ] Saves from the previous release open correctly (P1-1)
- [x] Damaged storage doesn't stop the game (P0-2, P0-3)
- [x] The game continues when either engine fails (P0-5)
- [ ] Unexpected errors are shown (yes, P0-4) and recorded (P1-4)
- [ ] Coaching accuracy measured, if coaching changed (P2-1)
- [ ] Played by keyboard and with a screen reader, if the page changed
- [ ] Tried on a real phone or tablet
- [ ] Rollback steps written and tried (P2-6)

## Not Recommended

- **A framework, TypeScript conversion or new bundler.** Large change, and it fixes none of the risks above.
- **A server, accounts or remote error tracking.** New ways to fail, and it gives up privacy.
- **More fallback engines or general retry layers.** Two engines are enough; the gap is noticing failure.
- **A deep error class hierarchy.** A short list of failure kinds does the job.
- **Chasing 100% coverage.** Cover the paths that lose a game or mislead a learner.
