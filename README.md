# ⣠⣴⣾ aitop

[![npm](https://img.shields.io/npm/v/@sejuneoh/aitop)](https://www.npmjs.com/package/@sejuneoh/aitop)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/SejuneOh/aitop/blob/main/LICENSE)

**`top` for your AI coding agents.** One live terminal screen for every Claude Code, Codex CLI, Antigravity and Claude Desktop Cowork session on your machine (Gemini CLI by process). No setup step, no hooks, no telemetry.

> `npx @sejuneoh/aitop`
>
> `npm i -g @sejuneoh/aitop`

- The first line tries it with no install.
- The second installs it. Then just run `aitop`.

![aitop: a session starts waiting, jumps to the top, and its resume command shows in the detail panel (demo data)](https://raw.githubusercontent.com/SejuneOh/aitop/main/docs/demo.gif)

- **See who needs you.**
  - A waiting session jumps to the top and `n` takes you there.
  - Add `--notify=waiting,done,context` for desktop alerts, or `aitop --line` for a tmux status line.
  - `o` shows which terminal a session runs in and, with Zellij 0.44.1 or later, moves focus to its pane. A `done` alert is skipped for the Zellij pane you are already looking at.
- **Know which session is which.**
  - Every row shows the session name (your `/rename` or the tool's title).
  - `y` copies a resume command, and `--report sessions` prints yesterday's sessions with cost for your standup.
- **No setup, no hooks, no telemetry.**
  - aitop only reads the logs the tools already write. It changes no settings and needs no network, ports or dependencies. The one exception is the opt-in [`--remote`](#remote-hosts-and-wsl-distros), which runs your own `ssh` or `wsl.exe`.
- **Several vendors on one screen.**
  - Claude Code, Codex CLI, Antigravity (CLI and app), Gemini CLI and [Claude Desktop Cowork](#claude-desktop-cowork) side by side, from [several history folders](#several-claude-or-codex-profiles) (`~/.claude`, `~/.claude-work`, ...).
  - The tools now have their own session screens too (Claude Code `claude agents`, Codex `codex agents`, Antigravity `/usage`), each showing only its own sessions.
  - [`--remote`](#remote-hosts-and-wsl-distros) adds SSH hosts and WSL distros to the same screen, with no daemon.

**Contents**

- [Quick start](#quick-start)
- [Features](#features)
- [Subagents](#subagents) · [Daily and monthly reports](#daily-and-monthly-reports) · [Session report](#session-report) · [Call tree](#call-tree)
- [Notifications](#notifications) · [tmux status line](#tmux-status-line) · [Several Claude or Codex profiles](#several-claude-or-codex-profiles)
- [Resume a session elsewhere](#resume-a-session-elsewhere) · [Find a session's terminal](#find-a-sessions-terminal) · [Monitor](#monitor) · [Remote hosts and WSL distros](#remote-hosts-and-wsl-distros) · [JSON output](#json-output) · [Language](#language) · [Measuring refresh time](#measuring-refresh-time)
- [What aitop can't see](#what-aitop-cant-see) · [How it differs from similar tools](#how-it-differs-from-similar-tools) · [Install](#install) · [License](#license)

## Quick start

> `aitop`

- Live screen.

> `aitop --all`

- Include sessions that ended in the last 24 hours.

> `aitop --once`

- Print the current state once and exit.
- Piped or redirected to a file, it prints only the content: no padding lines to fill the screen height, no trailing spaces and no key bar.

> `aitop --json`

- Print a snapshot as JSON and exit. See [JSON output](#json-output).

> `aitop --doctor`

- Check which tools and logs aitop can see.

> `aitop --line`

- Print one short status line and exit (for tmux, e.g. `$54.13 wait 2 fix-login 3m run 3 $3.1/h`). See [tmux status line](#tmux-status-line).

> `aitop --report sessions`

- Yesterday's sessions with cost, for standups (`--md`, `--json`). See [Session report](#session-report).

> `aitop --help`

- A short summary (about 15 lines, fits 80x24): the main options and the always-shown keys. `aitop --help all` (also `-h all`, `--help=all`) prints every option and the keys of each view.
- A mistyped option prints the error with the closest match and a pointer to `aitop --help` (two lines, no full help), like `unknown option --notfy (did you mean --notify?)`, and exits with 2. A bad `--theme` value works the same way.

**Keys on the live screen**

- Menu tabs: the line under the header is `[1 Sessions]  2 Progress  3 Cost  4 Resources  5 Limits`. `Tab`/`Shift-Tab` moves to the next or previous tab (wrapping around), `1`-`5` jumps straight to one (over the monitor or the period view these close it and switch). Each tab shows one feature on the whole screen. Sessions is the session table with its detail, lists, diff and source; Progress lists the sessions that need you, the working ones and recent events (`↑↓` picks one, `Enter` opens its detail on the Sessions tab); Cost shows the last 24 hours, by tool and by model; Resources shows PC CPU/RAM/network and per-session CPU/memory (measured only while this tab is shown); Limits shows the Claude 5-hour and 7-day limits, context per session and today's tokens. The tab line shows at every size, even below 60x12, and the narrow forms shorten the names (`1 2 [3 Cost] 4 5`). aitop always starts on the Sessions tab, and leaving it and coming back keeps your place for this run. `--once`, pipes, `--json`, `--line` and `--statusline` have no tab line.
- `↑↓` select · `n` next session to check · `/` search · `s` sort · `g` group
- `p` pin · `f` changed files · `v` artifacts (Enter views the source) · `o` where it runs (Zellij 0.44.1+: focus the pane) · `a` waiting alerts on/off · `t` theme · `m` [monitor](#monitor) · `?` keys · `q` quit
- The key bar keeps its order at any width. When it runs short the less used keys drop out first (monitor `m` first, then alerts, copy, cost, ended, pin, …, then `d`, `g`, `s`); `? keys` and `q quit` always stay, and every hidden key is listed under `?`. `⏎ detail` stays too, except on narrow screens where the preview line above already shows it. A non-default sort or group shows its value on the chip (`s sort:cost`, just `cost` when narrow).
- On the first live run a one-line hint (`Tip: ⏎ detail · n next to check · ? keys`) shows in the key bar for 10 seconds. It does not block the screen and is remembered in `hints.json` in the cache folder, so it shows once.
- The same keys work everywhere. `Enter` or `l` goes one level in (table → detail → list → diff or source), `Esc` or `h` one level out. `Esc` never quits; on the table it only clears the search. `↑↓ j k` moves one line, `PgUp PgDn space` one page, `Home End` to the first or last, in the table, lists, diff, source and help alike. `Tab` changes the menu tab (not while typing a search, where it is ignored). In the detail `[ ]` switches between changed files and artifacts, and in a list it moves to the other list; in the diff and the source `[ ]` still steps to the previous or next file or artifact. `←→` only changes the prompt tab in the file list.
- The diff and the artifact source open full screen in the same frame. Table keys (`c e y d s g p n /`) are ignored there.
- At 230x30 or larger the detail panel sits in a column to the right of the table (60 to 90 wide) instead of below it, and the table grows down to show more rows. The split only starts once every table column (MODEL, PROJECT and the rest) fits at its full width beside the panel, so no column drops out; only STATUS, which takes the spare width, narrows, to no less than 46 columns (the panel stops growing at 90 columns, so on wider screens STATUS widens again). The selected row's full status text (a long `$` command or a waiting request) wraps onto up to three lines at the top of the panel. Below 230 columns the panel stays under the table.
- `d` shows or hides the detail panel, remembered per screen size. Below 100x30 (for example 80x24) the panel starts folded and a two-line preview of the selected session sits above the key bar (name, folder, branch; status, cache, cost, ctx, file and artifact counts). For a waiting session the second line shows the wait, plus the first line of the request only with `--show-requests`. `Enter` opens the folded panel at its usual size while you are inside it, and it folds again when you are back on the table. Below 60x12 only the table shows and the `Enter`, `d`, `f` hints are hidden.
- When the table overflows, waiting and stopped sessions stay on screen. The hidden-sessions line counts the rest, like `… +12 sessions (1 waiting · 2 stopped)`.

**Themes**

> `aitop --theme auto|dark|light|contrast`

- `dark` for a dark terminal (default), `light` for a white one, `contrast` is high contrast for a black background: text at 7:1 or more, borders at 3:1 or more, and red-green color blind safe (`--color-blind` keeps the same palette).
- `auto` (or no value) picks `dark` or `light` from `COLORFGBG`, and dark when that is unknown. Use it to undo a `theme` set in the config file.
- Also `AITOP_THEME` and config `theme`. Order: option > `AITOP_THEME` > config file > `auto`.
- aitop does not paint the screen background, so `contrast` is unreadable on a white terminal. `aitop --doctor` warns when `COLORFGBG` reports a light background.
- Press `t` on the live screen (table, detail, lists, diff or source) to switch `dark` → `light` → `contrast` for this run only. With `--color-blind` the color blind palettes take part (`dark-cb` → `light-cb` → `contrast`). The config file is not changed. With `NO_COLOR` it only shows a note.

**Color depth**

> `aitop --color auto|truecolor|256|16|none`

- aitop draws 24-bit colors. Some terminals cannot show them, so `auto` (default) lowers the depth only when it is sure:

| Terminal | Depth |
|---|---|
| GNU screen (`STY` set, checked before `COLORTERM` because screen inherits the outer one) | 256 |
| `COLORTERM=truecolor` or `24bit` | 24-bit |
| macOS Terminal.app (`TERM_PROGRAM=Apple_Terminal`) | 256 |
| Linux console (`TERM=linux`) | 16 |
| anything else (including SSH sessions without `COLORTERM`, and tmux, which converts colors itself) | 24-bit, as before |

- `256` turns each theme color into the nearest color of the 6×6×6 cube and gray ramp, keeping text contrast (4.5:1 or more, 7:1 for `contrast`). `16` picks the basic ANSI color of the same hue; light background bands (selected row, waiting row, diff) are not drawn there, and the row marks (`▶`, `◆`) remain.
- `24bit` is the same as `truecolor`, `none` is the same as `NO_COLOR`. `NO_COLOR` always wins over `--color`.
- Also `AITOP_COLOR` and config `color`. Order: option > `AITOP_COLOR` > config file > `auto`. `aitop --doctor` shows the depth in use and why (for example `256 colors · STY=…`).

**Config file**

- Settings can also go in `~/.config/aitop/config.json` (`%APPDATA%\aitop\config.json` on Windows).
- `prices` overrides or adds model prices (USD per 1M tokens) without waiting for an aitop update. Fields: `input`, `output`, `cacheRead`, `fast` (multiplier), `long` (`{ "over", "input", "output", "cacheRead" }`). A model already in the built-in table takes only the fields you give; a new model needs `input` and `output` (`cacheRead` defaults to 0.1 × `input`). Names follow the same matching as the built-in table (`claude-opus-5-5[1m]` uses `claude-opus-5-5`). Nothing is fetched from the network.

  ```json
  { "prices": { "claude-opus-5-5": { "input": 3, "output": 15 }, "my-local-model": { "input": 0.5, "output": 2 } } }
  ```

  An entry with a negative or non-numeric value or an unknown field is skipped on its own and reported by `aitop --doctor` and `aitop --print-config`. While custom prices are in use, `--print-config` lists them (override or added) and the header label reads `API cost·custom` (`API*` when narrow). Changing `prices` recalculates cached costs and the monthly archive.
- `layout` is no longer used: it set the screen size for the 2x2 dashboard of 0.54, which menu tabs replaced. A config file that still has it loads without error, and `aitop --doctor` and `aitop --print-config` note that it is unused, so you can remove it.
- See `aitop --help all` or the [detailed manual (Korean)](https://github.com/SejuneOh/aitop/blob/main/docs/README.ko.md).

## Features

- **Live status** of every session and its subagents: thinking, running a tool, waiting for you, idle, or stopped by an error.
  - Subagent rows show how long they have run ([details](#subagents)).
- **Stopped by an error**: `! Login needed`, `! Connection lost`, read from the API error lines Claude Code already logs.
- **Prompt cache countdown** for Claude sessions waiting on you or idle: `cache 3:12` after the status text.
- **Tool run time** while a session runs a tool: `Tool · Bash · 4m12s`.
- **Waiting alerts**: blocked sessions jump to the top, with optional bell, desktop notification or hook command.
- **Find the terminal**: the detail panel shows where a session runs (`zellij sincere-magpie · pane 18`), and `o` focuses that pane on Zellij 0.44.1 or later ([details](#find-a-sessions-terminal)).
- **Tokens and cost** per session and for today / last 7 days, estimated at public API list prices. This is not your bill.
- **Changed files and diffs** per session and per prompt.
- **Monitor** (`m`): a GitHub-style heatmap of each running session's tokens per hour over the last 24 hours, with whole-PC CPU, RAM and network on top ([details](#monitor)).
- **Artifacts** a Claude or Cowork session (or its subagents) published with the Artifact tool, with clickable links.
- **Read-only**: no network, no ports, no dependencies. It only reads the session logs each CLI already writes, and writes only to its cache folder (`~/.cache/aitop`: read positions and totals, plus small files like `summary.json` and the first-run hint `hints.json`). The debug log (`--debug`) and the [`AITOP_PROF`](#measuring-refresh-time) file are written only when you turn them on. Only [`--remote`](#remote-hosts-and-wsl-distros), when you turn it on, uses the network (through your `ssh`).

<details>
<summary>Details: stopped sessions, cache countdown, tool run time, context gauge, artifacts, tool line</summary>

**Stopped by an error**

- It sorts right under waiting and pinned sessions.
- It is counted on its own as `! 1 stopped` in the header, the window title (`(2◆ 1! 1●)`), `n` and `--line`.
- It never counts as done.

**Prompt cache countdown**

- Warning color under a minute, dim `cache expired` after.
- Estimated from the log's `cache_creation` 5m/1h tokens and the last request start, per the [prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- Dropped first on narrow screens, except under a minute, when the status text is shortened instead.
- `--json` has `cacheExpiresAt`.

**Tool run time**

- Measured from the open tool call's start (Claude `tool_use`, Codex `function_call`, Antigravity running step).
- Shown after one minute, in a dim warning color from ten minutes (Claude Code's Bash timeout max).
- Not counted while waiting for approval.
- Dropped first on narrow screens, after the verb: a narrow STATUS cell keeps the target and time (`Bash $ npm test · 9m55s`). `--json` has `toolStartedAt`.

**Why line**

- Under the status in the detail panel, a `Why:` line shows only since when and on what evidence (`Why: for 3m · per status file`, `Why: status guessed (from log modified time)`). When the start time is not in the logs and the modified time stands in, it reads `for about 3m`. The request text is quoted only with `--show-requests`. Times come from the logs, so restarting aitop does not reset them. It is the first line to drop when space is short; below 100 columns it shows only when the panel is 18 rows or taller, taking a row from recent activity (not at 80x24). `--json` has `waitSince` (ISO, `null` when unknown) and `statusGuessed`.

**Context gauge**

- The percent is always shown next to the bar; from 85% the bar and number turn the warning color. Under `NO_COLOR` the bar is `███░░`, and a gauge that reads 0% has no filled cell.

**Artifacts**

- The detail panel shows `── Artifacts N ──` when a session published any: `title · v1→v3 · 14:02 · claude.ai/…`, plus `edited in place` for an `edits` publish `org` for an org-shared link and `public` for a public one (nothing for `owner`). The version range comes from the publish sequence number; without one it is left out. When space is short, the latest few and `+N`.
- Only `https://claude.ai/` addresses become OSC 8 links. Under `NO_COLOR`, in piped output and in terminals not known to support links they are plain text; `FORCE_HYPERLINK=1` or `0` overrides. Only the title, address, publish sequence number, time, audience and whether `edits` was used are read (no file paths or edit contents).
- `--json` has `artifacts` per session (`title`, `url`, `versionFrom`, `versionTo`, `updatedAt`, `audience`, `viaEdits`); `url` is `null` unless it is a `https://claude.ai/` address.
- `v` moves into the list, `↑↓` picks and `Enter` shows the source full screen (`↑↓` · `space` · `PgUp/PgDn` · `Home/End` scroll, `[ ]` previous/next, `Esc` back one step). The source is looked up only then: the local file at the published path (a regular file, not a symlink, first 2MB), else the last `Write` of that path in the same session's transcripts (subagents included, marked `may differ from the published version` when an `Edit` or an `edits` publish came after it), else `no source`. HTML is never run: scripts, styles, templates and comments are dropped and headings, paragraphs, lists, tables, code and quotes are shown as text, with `data:` images as `[image 120KB]`. Markdown gets simple headings, lists and code blocks.

**Tool line and empty screen**

- Tools with no live session and no use for 7 days leave the tool line. Its end tells the two kinds apart: `not installed: codex  unused 7d: gemini` (counts when space is short). Turn it off with `"hideIdleTools": false`.
- When a tool's process runs but it has no session records yet, the empty screen says so first (`agy running, but no session records to read yet.`) and what to do next.
- The `?` key is always labeled `help`, at any width.

</details>

## Subagents

Subagents show as `├─` rows under their session, on the live screen.

> `aitop`

- While one works, its row shows how long it has run, marked with `◷` so it is not read as IDLE (`◷42s`, `◷3m12s`, `◷1h05m`).
- A dim `stalled?` appears when a working subagent's log has not changed for 3 minutes. It is only a guess.
- While it runs a tool that can be slow, the limit is 10 minutes.
- When an Antigravity subagent waits for your approval, its parent row waits too, as `<agent>: <tool>`.
- Antigravity `/swarm` workers (conversations like `@fix-1`, `@verifier`) show under the coordinator as subagents, with their cost added. A parent id wins; without one, a row is grouped only when a conversation whose id equals its `group_id` (the coordinator) is listed. Preview: based on the official docs, not yet checked against real swarm logs.
- A `claude -p` run started from a Claude session (by its process, or from `~/.claude/jobs/<id>/` once ended) shows as a `-p` row under that session, with its cost added; one with no parent (cron) stays on top marked `auto` and never counts as waiting for you.
- If the parent session stays open for more than 24 hours, `claude -p` runs that ended before that are left out of its total.

<details>
<summary>Details: <code>stalled?</code> and Antigravity waits</summary>

**`stalled?`**

- Slow tools: Bash, PowerShell, a nested agent, web fetch or search, an MCP tool, agy `run_command`.
- It never shows while the session waits for you.
- It does not change sorting, alerts, the window title or `--line`.
- `--json` has it per member as `stalled`, with `startedAt` and `lastActivityAt`.

**Antigravity subagent waits**

- The session jumps to the top and counts for `n`, `--notify` and `--line`.
- If the parent waits itself, its own wait shows first.
- Other waiting subagents show on their own rows.

</details>

## Daily and monthly reports

Tokens and cost (API list price, like the header) per day or per month, newest first, with a total row, then exit.

> `aitop --report daily`
>
> `aitop --report daily --by model --days 14`
>
> `aitop --report daily --by project --days 7`
>
> `aitop --report monthly --by model --months 6`

- `aitop --report daily`: daily cost table and exit.
- `aitop --report monthly [--by tool|model|project] [--months N] [--json]`: monthly cost table (last 12 months) and exit, for up to 12 months.
- `--by`: columns per tool by default, per model with `--by model`, or per project with `--by project`.
- `--days N`: goes back up to 30 days.
- `--json`: the same numbers for scripts.

<details>
<summary>Details: projects, first run, monthly archive</summary>

**Project columns**

- A project is the last folder name of the working directory: Claude log `cwd`, Codex `turn_context.cwd`, agy workspace.
- Claude Code worktrees under `<repo>/.claude/worktrees/` count as the repo.
- `(unknown)` when missing.
- Extra columns beyond the terminal width are merged into `(others)`; `--json` lists all with a `paths` map.

**First run**

- The first daily run reads up to 30 days of logs, so it can take a while (progress shows on stderr).
- Later runs use the cache.

**Monthly archive**

- Past days are folded into `monthly.json` in the cache folder (`~/.cache/aitop`, outside the versioned cache) about two days later.
- So monthly totals survive cache rebuilds and Claude Code deleting old transcripts.
- The first monthly run reads up to a year of remaining logs once.
- `*` marks this month.
- `~` marks a month only partly counted (for example before the oldest remaining Claude log).
- `no data` marks a month with neither logs nor archive (unknown, not zero).
- The archive keeps token counts per type, so costs are recomputed when the price table changes.
- In `--json`, rows have `month`, `current` and `status` (`complete`, `partial` or `missing`).
- With several history folders, see the monthly rule in [Several Claude or Codex profiles](#several-claude-or-codex-profiles).

</details>

## Session report

Every session that used tokens in the period, highest cost first, for standups.

> `aitop --report sessions`
>
> `aitop --report sessions --md --plan 200`
>
> `aitop --report sessions --since 7d --json`

- Full form: `aitop --report sessions [--since yesterday|today|Nd|YYYY-MM-DD] [--plan USD] [--md|--json] [--show-prompts]`.
- `--since`: default is since midnight yesterday; at most 30 days back.
- `--plan 200`: adds how many times the period's share of a $200/month subscription (period days / 30) you used. Still in API list price and not your bill.
- `--md`: Markdown you can paste (`|` and line breaks escaped).
- `--json`: the same numbers for scripts.
- `--show-prompts`: first prompts are hidden unless you pass it, so they do not end up in shared output (session names still show).
- A summary card on top shows the total, the share per tool and the session count.
- The card's last line totals the waits (`Agents waited for you 1h12m (estimate)`).

<details>
<summary>Details: columns</summary>

- Tool.
- Main model (`+N` more).
- Project (same rule as `--by project`).
- Session name: your `/rename` name, then the tool's title, then the folder.
- Start and end of activity within the period.
- Time the agent waited for you (see below).
- Tokens.
- Cache: prompt cache hit rate, cache reads / (input + cache reads + cache writes), subagents included (`-` when unknown). The detail panel shows the same number next to the token total, and `--json` has `cacheHitRate` (0 to 1, `null` when unknown) per session in both `aitop --json` and the session report.
  - Codex does not log cache write tokens (always 0), so its rate means slightly more than Claude's.
- Cost (API list price). Unpriced models are left out, not guessed, and `--json` marks them with `unpriced`.
- Files changed (`-` when unknown, always for agy).
- Claude subagents are counted in their parent session.

</details>

<details>
<summary>Details: how "waited" is estimated</summary>

- Waited is an **estimate**: the sum of gaps from the agent's last line (reply or tool result) to your next input.
- Inputs for Claude: prompts you typed (slash commands included) and answers you picked in a permission dialog or AskUserQuestion.
- Inputs for Codex: `user_message`.
- Prompts queued while the agent worked and background task notifications do not count.
- An interrupt restarts the clock.
- The logs do not say whether you were at the screen, so **time away cannot be told apart** from waiting.
- Each gap counts for at most 2 hours, so a session left open overnight does not swamp the total.
- A Claude permission dialog's start time is not logged. The gap runs from the tool call to its result and includes the tool's run time after approval.
- Codex does not log approvals, so only prompts count there.
- Gaps crossing the period start count only the part inside.
- Subagents are not counted (parent session only).
- Each session is summed on its own, so with sessions running side by side the total can exceed wall-clock time.
- agy shows `-`.
- `--json` has `waitedMs` (milliseconds, `null` when unknown) per session and in `summary`.

</details>

## Call tree

The call tree of one Claude Code session with cost per tool call: each prompt, the tool calls under it and subagents under their `Agent`/`Task` call.

> `aitop --report trace fix-login`
>
> `aitop --report trace 1a2b3c4d --json`

- Full form: `aitop --report trace <session> [--md|--json] [--show-prompts]`.
- Each line has duration, tokens and estimated cost (API list price).
- `<session>`: the start of its id (as in `--json` and the resume command), a log file path, or a `/rename` name or title.
- `--md`, `--json`: Markdown or JSON output.
- `--show-prompts`: commands, paths and prompt text are hidden unless you pass it. Secrets are masked either way.
- It reads the log once and writes nothing.
- Codex and Antigravity sessions are not supported yet.

<details>
<summary>Details: cost split, folding, markers</summary>

- A tool line gets the cost of the reply that called it, split across the tools that reply called.
- Subagent and prompt lines total their whole branch.
- Totals can differ slightly from the session cost in other reports (subagent lines in very old logs are not placed in the tree).
- Repeated calls of one tool are grouped (`Grep ×38`).
- Branches deeper than a subagent's own steps are folded.
- Past 300 lines, the oldest prompts, and then the earliest steps inside a prompt or subagent, are left out and marked `N earlier steps left out`.
- Failed calls show `✗`, calls without a result yet `⠿`.
- `(no result)` shows when a later prompt came first or the log has not changed for over 15 minutes.

</details>

## Notifications

Alerts when a session starts waiting, finishes a long turn or fills its context. Off by default and only on the live screen.

> `aitop --notify`
>
> `aitop --notify=waiting,done,context`
>
> `aitop --on-waiting 'my-hook.sh'`

- `--notify`: desktop notification when a session starts waiting (notify-send on Linux, osascript on macOS, a Windows notification through PowerShell on WSL and Windows).
- `--notify=waiting,done,context`: pick the kinds. Plain `--notify` uses the config file kinds, or waiting only when none are set.
- `--on-waiting`: run a command with `/bin/sh -c` (`cmd.exe /d /v:on /s /c` on Windows) for the same events (10 second limit, runs as you).
- Sessions already waiting (or already over 90% context) when aitop starts are not reported.
- Press `a` on the live screen to turn desktop alerts on or off for this run only. The config file is not changed. The state (`alerts:on` or `alerts:off`) shows on the key line when there is room, and always on the "now" line of the `?` help. If no alert tool is found, it shows off.
- When alerts are off and a waiting session first shows up (including one already waiting when aitop starts), the key line shows `turn on waiting alerts: a` once per run. If the help or search is open, it waits until you close it. It does not show when you turned alerts off yourself (config file `"notify": false` or `--no-notify`).

**Kinds**

- `waiting`: a session starts waiting for your approval or answer.
- `done`: a session that was busy for over 3 minutes in one turn (config `doneMinutes`; time spent waiting for approval does not count) goes idle and stays idle for 5 seconds. Once per turn.
- `context`: context use passes 90%, once. It re-arms after it drops below 85% (for example after compaction).
- A `done` desktop notification is skipped while you are looking at that session: a client attached to its Zellij session has that very pane focused (`zellij action list-clients`, asked only when a `done` alert is due). Local Zellij sessions only. If the check fails, takes over 1 second or the session can't be checked (remote, odd name, no zellij), the alert shows. `waiting` and `context` are never skipped, and the `--on-waiting` hook still runs. Turn it off with `--no-skip-focused` or `"skipFocused": false`.

<details>
<summary>Details: <code>done</code> exceptions, hook, config file</summary>

**Not reported as `done`**

- Brief idle gaps between tool calls, approval waits, ended sessions and subagents.
- Sessions stopped by an API error and sessions whose status is guessed from file times.

**Hook**

- The hook keeps its name (`--on-waiting`) for all kinds.
- It gets `AITOP_EVENT` (`waiting`, `done` or `context`) in its environment.
- It also gets `AITOP_TOOL`, `AITOP_PROJECT`, `AITOP_SESSION_ID`, `AITOP_CWD` and `AITOP_WAITING_FOR`, plus `AITOP_HOST` (the [remote](#remote-hosts-and-wsl-distros) name, empty for local sessions) and `AITOP_WHERE` (the [terminal location](#find-a-sessions-terminal), empty if unknown).

**Config file and switches**

- `"notify": true` or `"notify": ["waiting", "done", "context"]`.
- `"onWaiting": "..."` (the file must be `chmod 600`; on Windows it must be under your profile instead, see [Install](#install)).
- `"doneMinutes": 5`.
- `"skipFocused": false` (or `--no-skip-focused`; `--skip-focused` turns it back on) always shows `done` desktop notifications.
- Plain `--notify` keeps the kinds from the config `notify` list (waiting only when there is none).
- `--no-notify` turns off only the desktop notification: the hook still follows those kinds.
- `--bell` stays waiting only.

</details>

<details>
<summary>Details: WSL, D-Bus, notification text</summary>

- On WSL and Windows, aitop shows a Windows notification through `powershell.exe` (as Windows PowerShell, no setup needed). On Windows it uses the one under `%SystemRoot%` first, then the PATH.
- It falls back to notify-send when `powershell.exe` is not on the PATH.
- notify-send needs a D-Bus session bus. When `DBUS_SESSION_BUS_ADDRESS` is unset or its socket file is missing, notifications cannot show and `--doctor` marks the line with `!`.
- A missing tool or a failed notification is skipped quietly.
- The body shows the session's own name when it has one (Claude Code `/rename`, or a name given by a peer session; Codex `thread_name`), otherwise the project.
- A `done` notification for one session also shows numbers only: for the last turn only, the time since its prompt, files changed (lock and build files not counted) and cost, plus the terminal location, like `fix-login · 6 min · 3 files · $0.42 · zellij magpie/18`. Parts that are 0 or unknown are left out, and so is the cost while the log is still loading or a model has no price. No file names or answer text.
- Desktop notifications can appear on the lock screen, so the name is visible there too.

</details>

## tmux status line

One short status line for tmux, then exit.

> `aitop --line`
>
> `aitop --line=tmux`

```tmux
set -g status-right '#(aitop --line=tmux)'
set -g status-interval 15
```

**What it shows** (items that are 0 are left out)

- Today's cost (API list price, `/$<budget>` when a daily budget is set).
- The sessions waiting for you, with the longest waiting one's name and wait time: `wait fix-login 3m` for one, `wait 2 fix-login 3m` for more.
- The Claude Code sessions stopped by an API error (`stop 1`, read live).
- The number of sessions running (`run 3`).
- Spend over the last hour.
- Claude usage limits at the end (`5h23% 7d41%`) once [`--statusline`](#claude-usage-limits) has saved them.
- `aitop idle` when there is nothing to show (`idle` or `-` in a very narrow `--line-width`), so an empty line never looks like a broken setup.

**Options**

- `--line=tmux`: adds tmux colors. `NO_COLOR` turns them off.
- `--line-width N` (default 40): drops items from the end.
- In tmux always use `--line=tmux`: it escapes `#` in session names.

<details>
<summary>Details: width, cache, escaping</summary>

**Waiting and width**

- Waiting sessions are read live for Claude Code. Names are cut to 12 columns with `~`.
- The waiting name goes before the waiting count, after `stop`.
- With a daily budget and a waiting name, `$/h` often does not fit in 40, so raise `--line-width` to keep it.

**Cache**

- It reads only aitop's cache, so it is fast once `aitop` has run before.
- With no cache yet it prints `...` after about 1.5 seconds.
- The running count (and waiting Antigravity sessions with their names) come from a small summary that the live screen, `--once` and `--json` write to the cache.
- When no summary is newer than 60 seconds, `run` is left out rather than shown wrong.

**Escaping**

- Session names come from your sessions. Plain output could let tmux expand a `#{...}` or `#(...)` inside a name.
- In a zsh prompt with `PROMPT_SUBST`, a `%` in a name can be expanded by zsh.
- So escape `%` (for example `${$(aitop --line)//\%/%%}`) or use the line only in tmux.

</details>

## Claude usage limits

See how much of your Claude 5-hour and 7-day limits you have used, without any network call.

Claude Code sends these numbers only to its status line command, and does not write them to its logs. So add `aitop --statusline` to the status line yourself, in `~/.claude/settings.json`:

```json
{ "statusLine": { "type": "command", "command": "aitop --statusline" } }
```

That prints a short line such as `5h 24% (2h10m) | 7d 41%`. To keep the status line you already have, put its command after `--`:

```json
{ "statusLine": { "type": "command", "command": "aitop --statusline -- npx -y ccstatusline" } }
```

- aitop passes the same input to that command and prints its output and exit code as they are (2-second limit).
- The words after `--` run as an argument list, without a shell. A single argument with spaces (`aitop --statusline -- "my-status --short"`) runs through the shell (`/bin/sh`, or `cmd.exe` on Windows). On Windows, a command it cannot start directly (such as `npx.cmd`) is retried through `cmd.exe`.
- So a single path with spaces is read as a shell string: quote it inside, as in `aitop --statusline -- "'/opt/my tools/status'"` (or `"\"C:\Program Files\st\st.exe\""` on Windows).
- When the command runs over 2 seconds, or aitop itself is stopped, the command is stopped with everything it started (its process group, or `taskkill /T` on Windows). Output over 64 KB is cut.
- The command runs in its own session with no controlling terminal, so a script that reads `/dev/tty` (`tput cols`, `stty size </dev/tty`) may print something else. Read `COLUMNS` and other environment variables instead.

**Where it shows**

- The header, next to `claude`: `5h 23% · 7d 41%`. 80% and over in the caution color, 95% and over in the warning color. Folded away first on a narrow screen.
- `--json`: `limits.claude` (below), `--line`: `5h23% 7d41%` at the end.
- `--doctor` and the `?` help: whether the status line is connected and when it last saved.

**What it saves**

- Only `rate_limits.five_hour`, `seven_day` and `spend_limit`: the used percentage and reset time. Model, folders, session id and cost are not saved.
- The file is `claude-limits.json` in aitop's cache folder (next to `summary.json`, mode 0600). A Claude config folder other than `~/.claude` (told apart by the status line's `transcript_path`) gets its own `claude-limits-<12 hex>.json`; only a hash of the folder path is used, never the path itself. Each file is replaced on each change, never sent anywhere.
- Each file also keeps the times the 5-hour and 7-day percentages changed (at most 120 and 240 per window, started again when the window resets). If a window is missing from an update, this record is kept until its reset, but the screen only shows windows from the latest update. The record is not shown yet.
- A window is hidden after its reset time, and everything is hidden when nothing was saved for 7 days.
- With several Claude config folders, the one that saved last is shown. Accounts switched inside one config folder share a file. Limits on [`--remote`](#remote-hosts-and-wsl-distros) hosts are not merged in.
- Values come only on claude.ai Pro, Max and Ultra plans (or behind a Claude apps gateway with a spend limit), and only after the first reply in a session. Before that, the file is left as it was.

## Several Claude or Codex profiles

aitop reads `~/.claude` and `~/.codex` by default. List more profiles to read them too.

> `AITOP_CLAUDE_DIRS=~/.claude:~/.claude-work aitop`
>
> `aitop --print-config`
>
> `aitop --doctor`

- Config file: `"claudeDirs": ["~/.claude", "~/.claude-work"]` and `"codexHomes": ["~/.codex", "~/.codex-alt"]`.
- Or set `AITOP_CLAUDE_DIRS` / `AITOP_CODEX_HOMES` with paths joined by `:` (`;` on Windows).
- Order: `AITOP_*` > config file > an inherited `CLAUDE_CONFIG_DIR` / `CODEX_HOME` > default.
- `aitop --print-config` shows which source is used.
- `aitop --doctor` lists every folder it reads, plus folders that hold logs but are not read, with how to add them.

<details>
<summary>Details: paths, duplicates, monthly reports, look-alike folders</summary>

- Because of the order, a `CLAUDE_CONFIG_DIR` exported for Claude Code does not hide your config list.
- A value that is itself an existing folder is never split, so an old single path containing `:` keeps working.
- The same folder listed twice (also through a link) is read once.
- A session log copied into two folders is counted once.
- For monthly reports, a month counts as complete only from the day after the oldest remaining log of the folder that was cleaned most recently.
- So a folder with old logs cannot make a month look complete when another folder already lost logs for it.
- aitop does not read look-alike folders on its own.
- `--doctor` reports as not read: `~/.claude-*`, `~/.config/claude`, `~/.codex-*` and similar owned by you, and a `CLAUDE_CONFIG_DIR` / `CODEX_HOME` the config list left out.

</details>

## Antigravity desktop app

Conversations from the Antigravity desktop app show in the Gemini tab next to agy CLI ones. aitop reads the app folder when it exists.

> `aitop --doctor`
>
> `AITOP_AGY_APP_HOME=off aitop`

- Folder: `~/.gemini/antigravity`. On WSL, also `.gemini/antigravity` in your Windows home.
- The Windows home is `USERPROFILE` when it is passed in, otherwise each user folder in `/mnt/c/Users` except shared ones (Public, Default, ...).
- Only folders with `conversations/` are read. `aitop --doctor` shows them as `+ … Antigravity app` under agy.
- Turn it off with `"agyApp": false` in the config file or `AITOP_AGY_APP_HOME=off`. Give absolute paths (joined by `:` on Linux and macOS, `;` on Windows) to read only those. Other values (`on`, `1`, relative paths) are ignored with a warning in `--doctor` and `--print-config`.
- The detail panel shows `interactive · app` and `--json` has `source: "app"` (`"cli"` for agy CLI). No new table column.
- The 7-day usage and monthly reports add both.

<details>
<summary>Details: running state, files read</summary>

- The app process is not visible from WSL, so an app conversation counts as running when its log (`conversations/<id>.db-wal`) or the conversation list changed in the last 2 minutes.
- So an app conversation quiet for over 2 minutes shows as ended, and a closed app stays running for up to 2 minutes.
- App conversations cannot be resumed with the agy CLI, so no resume command is made.
- The app folder also holds sign-in tokens and other files. aitop opens only `conversations/` and `conversation_summaries.db`, read-only (immutable).
- With `AITOP_AGY_HOME` set, the app folder is read only if `AITOP_AGY_APP_HOME` is set too (keeps tests away from real logs). `--print-config` then shows `agyApp false env (AITOP_AGY_HOME)`.
- To keep a slow `/mnt/c` cheap, the app folder's file list and log signatures are checked at most every 10 seconds. The 2-minute running check still uses the current time.
- The 7 day ledger checks app logs less often the longer they have been quiet: every 10 seconds while being written or within 2 minutes of a write, then every minute within an hour, every 5 minutes within a day, and every 10 minutes after that. Logs with no `-wal` are checked by the main file's modified time and size only. So a long-quiet chat written again without a `-wal` can reach the 7 day totals up to 10 minutes late (`--once`, `--json` and reports check every log older than 10 seconds).
- If the same conversation id is in both folders, the agy CLI one wins.

</details>

## Claude Desktop Cowork

Claude Desktop agent mode (Cowork) sessions show in the table as `cowork` in the TOOL column (Claude color), counted apart from claude in the tool row. aitop reads the app folder when it exists.

> `aitop --doctor`
>
> `AITOP_COWORK_HOME=off aitop`

- Folders: macOS `~/Library/Application Support/Claude`, Windows `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude` (Store install) and `%APPDATA%\Claude`. On WSL, `AppData/Local/Packages/Claude_*/LocalCache/Roaming/Claude` and `AppData/Roaming/Claude` in your Windows home (same rule as the Antigravity app).
- Only folders with `local-agent-mode-sessions/` are read. `aitop --doctor` shows a `cowork` line (`Claude app · N sessions`), or no line when there is no app folder.
- Turn it off with `"cowork": false` in the config file or `AITOP_COWORK_HOME=off`. Give absolute app folder paths (joined by `:` on Linux and macOS, `;` on Windows) to read only those. Other values are ignored with a warning in `--doctor` and `--print-config`.
- The name is the app's session title. Tokens, cost, progress and subagents come from the same jsonl log Claude Code writes. The detail panel and `--json` `entrypoint` show `local-agent`.
- Header today and 7-day totals, the monthly archive and `--report` (daily, sessions, trace) add them to Claude. A log that is also in `~/.claude/projects` is counted once.
- A pending permission request shows as waiting (◆) and counts for `--notify`, `--on-waiting`, `n`, the header, the window title and `--line`.
- The PROJECT column and `--report ... --by project` group them as `cowork`, or under the folder picked for the session (the column shows its last name). On WSL a Windows working folder (`C:\…`) shows as `/mnt/c/…`.

<details>
<summary>Details: running and waiting, files read</summary>

- Cowork runs in a VM the app starts, so its process is not visible. A session is running when the later of its `lastActivityAt` and its log's modified time is within 2 minutes. Archived sessions (`isArchived`) are ended.
- Waiting: if no answer (`permission_response`, `permission_denied`, `permission_auto_approved`), turn end (`result`) or restart (`init`) line follows the last `permission_request` at the end of the session's `audit.jsonl`, the session waits for that `tool_name`. There is no id linking requests and answers, so only the order counts, and a session whose log has no open tool call is not waiting.
- Waiting lasts regardless of the 2-minute rule for up to 1 hour after the request. Older requests count as abandoned and the session as ended.
- The session's log folder is `local_<id>/`, else the folder named after the first 8 characters of the id (scheduled tasks, meta `hostLoopMode`), else the parent folder name of the meta's working folder, at the same level. Only real folders (not symlinks) are used.
- Only three kinds of files are opened: the session meta `local_<id>.json` (only title, model, folder, picked folder, times, archived flag and log id are used), logs under `.claude/projects/**/*.jsonl`, and `audit.jsonl`. `.audit-key`, `.claude.json`, `policy-limits.json`, `outputs/`, `uploads/` and the like in the log folder are not opened either. Cookies, Local Storage, settings and subagent meta files in the same app folder are not opened.
- From `audit.jsonl` only the kind, tool name and time of permission lines are taken. Request contents (`tool_input`), signatures (`_audit_hmac`) and messages never reach the screen, the cache or `--json`. Cost comes from log usage, not `total_cost_usd`.
- To keep a slow `/mnt/c` cheap, the session list, meta, log list and `audit.jsonl` are checked at most every 10 seconds, so waiting can show up to 10 seconds late. The 2-minute running check still uses the current time.
- Sessions idle for over 7 days are known from their meta only; their log folders are not listed.
- No resume command is made. The format is private and may change with app updates; unreadable parts are skipped quietly.

</details>

## Resume a session elsewhere

Continue a session elsewhere, for example when you cannot jump to its tab, as in Windows Terminal with WSL. The detail panel shows a `Resume` command and `y` copies it. The panel wraps it at spaces, `/` and `\`, keeps the resume part (`claude --resume <id>`) on the last line(s), and keeps the session id on one line when the width allows. A long `cd` part is shortened in the middle with `…`; `y` still copies the whole command.

> Claude: `cd <dir> && claude --resume <id>`
>
> Codex: `cd <dir> && codex resume <id>`
>
> Antigravity: `cd <dir> && agy --conversation <id>`

- None for Gemini CLI.
- `y` copies the command to the clipboard with OSC 52.
- `--json` has the same command as `resumeCmd` per session (`null` if none).
- Nothing is sent to the session.

<details>
<summary>Details: data folders, when no command is made, clipboard</summary>

**Data folders**

- A session from a data folder other than `~/.claude` / `~/.codex` gets `CLAUDE_CONFIG_DIR=<dir>` / `CODEX_HOME=<dir>` before the tool, so it finds the right history.
- The same happens for any session while `CLAUDE_CONFIG_DIR` / `CODEX_HOME` is set.

**When no command is made**

- Claude finds sessions per folder, so without a known folder no command is made.
- Ids that are not UUIDs make none either.
- A short detail panel leaves the command out; use `y` or `--json` then.
- Paths and ids are shell quoted and control characters are stripped.

**Clipboard (OSC 52)**

- Windows Terminal, WezTerm, iTerm2 and kitty accept OSC 52.
- tmux needs `set -g set-clipboard on`.
- Other terminals ignore it silently, so copy the command from the panel.

</details>

## Find a session's terminal

The detail panel shows where the agent runs, for example `zellij sincere-magpie · pane 18`: a `Where` line after the branch on wide screens, the end of the summary line on narrow ones. It is the first thing to go when space runs out.

- Read from the session process's `/proc/<pid>/environ`, only `ZELLIJ_SESSION_NAME`, `ZELLIJ_PANE_ID`, `HERDR_PANE_ID`, `TMUX` and `TMUX_PANE`, once per process.
- Linux and WSL (Linux agents) only. Empty on macOS and Windows, for ended sessions and for tools without a pid.
- With Zellij 0.44 or later installed, the tab name is added (`zellij action list-panes`, cached 10 s, 1 s time limit).
- `o` shows the location in a toast and, for a Zellij session, copies `zellij attach <session>` with OSC 52.
- With Zellij 0.44.1 or later, `o` on a local Zellij session moves focus to that pane instead (`zellij action focus-pane-id terminal_<N>`). Just before, it checks that the pane still exists (`list-panes`) and that a client is attached (`list-clients`). One press runs one attempt, 1 s limit per command; presses while it runs are ignored. With no attached client, or when focusing fails, it copies `zellij attach <session>` instead. Nothing is typed into the agent. Remote sessions, odd session names and older Zellij keep the toast and copy above.
- Desktop alerts, `AITOP_WHERE` for `--on-waiting` and `where` in `--json` (`{ mux, session, pane, tab }`, `null` if unknown) carry the same location.

## Monitor

`m` opens a full-screen monitor; `m` or `Esc` closes it and you are back where you were. It shows, GitHub contribution graph style, how hard each running session worked hour by hour over the last 24 hours, with one line of whole-PC numbers on top.

```
 aitop · monitor · WSL                              ◆ waiting 1  ⠿ working 2  ○ idle 2  ·  03:00:42
 CPU ▕██░░░░▏ 37%   RAM ▕██░░░░▏ 41% 12.7/31.0G   ↓ 1.2MB/s  ↑ 84KB/s   today $5.38 · 3.6M tokens

 ── Activity per session ─────────────────────────────── last 24 hours · 1 cell = 1 hour · tokens ─
                                 06    09    12    15    18    21    00    03h   today tokens · cost
 ◆ docs-cleanup      claude  ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■         60.0k    ~$0.06
▌⠋ fix-login         claude  ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■          144k    ~$1.44
 ○ desktop-task      cowork  ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■             0         -

                             less ■ ■ ■ ■ ■ more      ◆ waiting  ⠿ working  ○ idle

 ── fix-login ──────────────────────────────────────────────────────────────────── picked session ─
   Running tool · Bash $ npm test   today 144k tokens · ~$1.44 · busiest 01-02h (82.0k)
```

- **Header**: how many sessions wait for you, work, or rest, and the clock.
- **PC line**: whole-PC CPU and RAM (Node `os`), RAM used/total, network receive and send per second, and today's cost and tokens (the same numbers as the main header). From 85% the CPU and RAM numbers use the warning color.
- **Heatmap**: one row per local live session (remote and ended sessions are left out), in the order aitop collects them (the main table's sort, group and pins do not apply here). Each cell is one hour; the rightmost cell is the current hour, and the labels above mark every third local hour. The data is the hourly token log each Claude Code, Codex and Antigravity session already keeps for the detail panel's "recent activity 24 h" bar; nothing new is collected. Subagent tokens are already in their parent's log, so subagents get no row of their own. Tools without a token log (Gemini CLI) show empty cells and `-`.
- **Shades**: an empty cell means no tokens that hour. Other cells take one of four shades relative to the largest cell on the screen, so rows can be compared with each other. Each palette has its own ramp (green on dark and light, blue on the color blind and contrast palettes, lighter or darker step by step). Under `NO_COLOR` the shade is the glyph: `· ░ ▒ ▓ █`, and with `AITOP_AMBIGUOUS=wide` `. : + * #`.
- **Today tokens and cost**: the session's tokens in cells since local midnight. The cost, marked `~`, is an estimate: the session's cost times today's share of its tokens (there is no per-hour cost log). It follows the `c` cost basis. The rows may not add up to the PC line's today total: that total comes from the daily ledger (actual prices per message, including sessions that already ended or run remotely), while a row spreads its whole cost evenly over its tokens.
- **Picked session**: its state and how long it has been in it, today's tokens and cost, and its busiest hour in the window.
- Layouts: below 60x12 a single numbers line. When the screen is narrow the cost column goes first, then the tool column, then the heatmap shows only the last 12 hours. Wider screens only widen the name column. Every line is exactly the terminal width.
- `↑↓ j k` pick a session, `Enter` closes the monitor and opens that session's detail, `?` keys, `q` quit. The `m` chip on the key bar is the first to drop when the bar runs short; `?` always lists it.
- Cost: aitop reads the PC numbers (once a second, the network every 2 s on macOS) only while the monitor is open, and redraws once a second for the clock (spinners turn like on the main table). Nothing is written to disk.

**Limits**

- The heatmap covers the last 24 hours, the length of the hourly log aitop keeps per session.
- No per-session network or CPU: the OS does not give per-process byte counts to normal users (Linux would need root or eBPF), and per-session CPU was dropped from this screen.
- On WSL the numbers are the WSL virtual machine's, not Windows'. The title shows `WSL`. On Windows the network shows `-`.
- Remote hosts (`--remote`) and GPUs are not covered.

## Remote hosts and WSL distros

See sessions on machines you manage (a VM, a dev server, another WSL distro) on the same screen.

> `aitop --remote dev,me@vm2,wsl:Ubuntu-22.04`
>
> config file: `"remotes": ["dev", "wsl:Ubuntu"]`

- aitop must be installed on each remote. Every 10 seconds aitop runs `ssh -o BatchMode=yes -o ConnectTimeout=5 -T -- <host> aitop --json --no-remote` (WSL: `wsl.exe -d <distro> -- aitop --json --no-remote`) for all remotes in parallel, 20 seconds per call.
- Auth and host trust are left to your ssh config and agent. aitop never asks for or stores passwords or keys, and never turns off host key checking.
- This is the only feature that uses the network, and only when you turn it on. `--no-remote` turns off the config file list for one run.
- The table keeps local sessions on top. Each remote follows under its own line: `── dev · 3 sessions · 10s ago ──`, or `── dev · not connected (timed out) ──`. Sorting, grouping and waiting-first work inside each block.
- Waiting bell and desktop alerts include remote sessions. `--on-waiting` gets `AITOP_HOST`.
- `y` copies a local command that reopens the session there: `ssh -t dev 'cd /repo && claude --resume <id>'` (WSL: `wsl.exe -d Ubuntu --cd /repo -- claude --resume <id>`).
- `--once` and `--json` wait for all remotes before printing.

<details>
<summary>Details: names, errors, what is not fetched</summary>

**Names**

- An ssh host alias or `user@host` (letters, digits, `.`, `_`, `-`), or `wsl:<distro>`. Up to 16.
- Values starting with `-`, ports (`host:22`), spaces and shell characters are refused at start (exit 2). Put a port or jump host in an `~/.ssh/config` alias.
- There is no automatic WSL distro discovery; name the distro.

**Errors on the remote line**

- auth failed, unreachable, no aitop on remote (exit 127), remote aitop too old (no `--no-remote` or no `schema` in its JSON), remote aitop newer (larger `schema`), timed out, bad response (broken JSON or over 8MB). Remote error output is not shown.
- A short connection drop keeps the remote's last sessions (the line shows the error and how old they are) and clears them after 3 failures in a row or 60 seconds. When a remote first connects, or comes back after being cleared, sessions already waiting are not alerted.
- So after a long drop (once the sessions were cleared), a session that started waiting during the drop is not alerted either: it becomes part of the new baseline.

**"no aitop on remote" although it is installed**

- `ssh host aitop` runs a non-login shell, so an aitop installed with nvm, fnm or a user npm prefix may not be on its `PATH`.
- Fix on the remote: put the `PATH` line (for example `export NVM_DIR=...` and `. "$NVM_DIR/nvm.sh"`) at the top of `~/.bashrc`, before the "If not running interactively, return" line, or link it once: `sudo ln -s "$(command -v aitop)" /usr/local/bin/aitop` (run it in a shell where `aitop` works; for nvm, link `node` the same way).

**Not fetched**

- Diffs (the detail panel shows file stats only), artifact sources (links still work), the remote usage totals (remote cost is not added to the header) and requests (`--show-requests`).
- `--report` and `--line` stay local.
- Remote output is treated as untrusted: only known fields are kept, text is stripped of control characters, masked and cut to 200 characters, and the counts are capped (500 sessions, 200 files, 50 members per remote).

</details>

## JSON output

> `aitop --json`
>
> `aitop --doctor --json`

- `--json` prints a snapshot as JSON and exits.
- For scripts, use `phaseKind`, a stable state name: `think`, `write`, `tool`, `team`, `waiting`, `idle`, `stopped`, `done`, `ended` (or `null`).
- `stopReason` says why a session is `stopped`: `{ "kind": "auth" }` login needed, `network` connection lost, `api` any other API error. `null` otherwise.
- `schema` (top level) is the JSON shape version, now `1`. It goes up only when an existing field changes meaning or shape.
- `limits.claude`: Claude usage limits saved by [`--statusline`](#claude-usage-limits), `{ fiveHour: { usedPercent, resetsAt }, sevenDay, spend?, at }` with ISO times, or `null`. `--doctor --json` has `limits: { connected, at, file, accounts, fiveHour, sevenDay }` (`accounts`: number of saved limit files).
- With [`--remote`](#remote-hosts-and-wsl-distros): each session has `host` (`null` for local) and `remoteId` (its id on that host; `id` is `<host>:<id>`), and `remotes` lists each remote as `{ name, kind, ok, error, version, schema, at }` (`[]` when off). `usage` stays local.

<details>
<summary>Details: text fields and where other fields are described</summary>

**Text fields**

- `phase` stays the Korean status text in every language (as does `AITOP_WAITING_FOR` for `--on-waiting`).
- Session `name` uses the same user-given names as the table.
- A Codex session's `name` changes from the folder name to its `thread_name` once it has one.
- `stopped` is an idle Claude session whose last log entry is an API error.
- Other text fields follow their own rules: with English selected, `--doctor --json` has Korean `tools.*.hint` but English `config.problems`.

**Other fields**

- `cacheExpiresAt`, `toolStartedAt`: [Features](#features).
- `stalled`, `startedAt`, `lastActivityAt`, `entrypoint`, `auto`, `parentId`: [Subagents](#subagents).
- `resumeCmd`: [Resume a session elsewhere](#resume-a-session-elsewhere).
- `where`: [Find a session's terminal](#find-a-sessions-terminal).
- `artifacts`: [Features](#features).
- Report output (`month`, `current`, `status`, `paths`, `unpriced`, `waitedMs`): [Daily and monthly reports](#daily-and-monthly-reports), [Session report](#session-report).

</details>

## Language

The UI follows your locale: English by default, Korean when the locale starts with `ko`.

> `aitop --lang ko`
>
> `AITOP_LANG=ko aitop`

- `--lang ko`: Korean screen, help, doctor and error messages.
- Set `AITOP_LANG=ko|en` (or `--lang`) to pick one, or `"lang": "ko"` in the config file.
- It covers the live screen, `--once`, `--help`, `--doctor`, error messages and desktop notifications.
- Keys and options work the same in both.

<details>
<summary>Details: how the language is picked</summary>

- Order: `--lang`, then `AITOP_LANG`, then `lang` in the config file, then `LC_ALL`, `LC_MESSAGES` and `LANG`.
- Korean when the locale starts with `ko`, English otherwise (including `C.UTF-8` and unset).
- If you used aitop on a `C.UTF-8` or `en_US` locale before, the screen, help and doctor output are now in English.
- Set `AITOP_LANG=ko` to keep Korean.

</details>

## Measuring refresh time

See where each refresh spends its time when the screen feels slow.

> `AITOP_PROF=/tmp/aitop-prof.jsonl aitop`

- Live screen only. Appends one JSON line per refresh to that file.
- On exit (`q`), prints p50 and p95 per source, the p95 and max time one refresh blocked the loop, and the loop delay max to stderr in one line.
- Blocking before the first full read finishes (startup) is shown apart as `startup max` and is not judged.
- After that, if the refresh block time p95 is over 100 ms or the loop delay max is over 300 ms, the line ends with `over the limit`.
- Off by default: no file is created, and the screen is the same when it is on.
- Silently ignored with `--once`, `--json`, `--line`, `--report` and piped output.

<details>
<summary>Details: what it records</summary>

- Time, bytes read and remaining read budget per source (claude, cowork, codex, gemini, agy, agy app, 7 day ledger, process list).
- Bytes read by agy are shown in one `agy` entry for both the CLI and the app. Only the time is split out as `agyApp`.
- How many agy app logs the 7 day ledger checked again, in `counts`: full checks that also read the change counter and `-wal` (`agyAppFull`), and quick checks done with one stat of the main file (`agyAppQuick`). Refreshes with neither have no `counts`.
- Draw time and block time per refresh (`syncMs`: from collecting to drawing).
- The 7 day ledger is read between refreshes in slices of about 20 ms, not inside a refresh. Its time since the last line is in `usage` but not in `syncMs`; a slice that blocks shows up in the loop delay. Bytes and remaining budget are those of the last slice.
- Loop delay is how late a 10 ms timer wakes (delays under 10 ms are not visible). The whole run `monitorEventLoopDelay` p50, p95 and max are also in the summary line.
- Process checks made inside a source (`isSessionAlive` and the like) count toward that source. Cache writes (`flushCache` and the like) count toward no source, only toward the block time.
- No session names, paths or log contents. Numbers only.
- A leading `~` is expanded to your home folder. Relative paths are from the folder you run aitop in.
- It does not create folders. If the folder is missing or not writable, it says so in one line and only profiling is turned off.
- A new file is created as 0600. An existing file keeps its permissions and each run appends to it.
- If the path is not a regular file (a FIFO, for example), it is not opened: it says so in one line and only profiling is turned off.
- On WSL, keep the file on the Linux side, not under `/mnt/c`, so writing it does not skew the numbers.

</details>

## What aitop can't see

- Sessions that run in the cloud or on another host (Claude Code on the web/`--cloud`, Cowork cloud tasks, Codex cloud tasks, Antigravity `--remote-agent`, SSH hosts) leave no history on this machine, so aitop can't show them.
- SSH hosts you can reach show up with [`--remote`](#remote-hosts-and-wsl-distros), if aitop is installed there.
- Remote Control sessions run locally and do show up.
- Codex app and VS Code extension sessions (one `codex app-server` process for many sessions) are paired by the logs that process holds open on Linux; elsewhere an app or IDE session counts as running while it was written after the server started and in the last 10 minutes. The detail panel and `--json` (`origin`: app, ide or cli, plus `originator`) show where a session came from.
- An app session is told apart by `source: vscode` and an `originator` containing "Desktop". The desktop app's real `originator` value is not confirmed yet; if it differs, the session shows as IDE with the raw value in brackets.

## How it differs from similar tools

| Tool | What it is | Agents | Setup |
|---|---|---|---|
| [ccusage](https://github.com/ryoppippi/ccusage) (★19.6k) | Cost reports from local logs | Claude Code and others | npm. Since v20.1.0 (2026-11-23) sends telemetry once a day by default |
| [abtop](https://github.com/graykode/abtop) (★3.9k) | Rust live dashboard | Claude Code, Codex CLI, OpenCode | Rate limits need a hook it installs |
| [agent-deck](https://github.com/asheshgoplani/agent-deck) | tmux session manager, remote and web UI | Claude Code, Codex, Gemini, Antigravity | Starts and manages the sessions itself |
| [claude-code-trace](https://github.com/delexw/claude-code-trace) | History viewer with a call tree | Claude Code, plus Antigravity and Codex plugins | Separate app |
| Built-in screens | `claude agents`, `codex agents`, Antigravity `/usage` | Their own tool only | None |
| aitop | Live monitor of local logs, with cost reports | Claude Code, Codex, Antigravity, Gemini CLI (process), Cowork | None: no hooks, no telemetry |

As of 2026-11-27.

## Install

Requires Node.js 22+ on Linux, macOS, WSL or Windows. Antigravity details and Codex logs compressed after 7 idle days (`rollout-*.jsonl.zst`) need Node 22.15+; on older Node they are skipped and `--doctor` says how many.

> `npx @sejuneoh/aitop`
>
> `npm install -g @sejuneoh/aitop`
>
> `aitop`

- `npx` runs the latest version without installing.
- `npm install -g` installs it. Then run `aitop`.

<details>
<summary>Windows: what works and how</summary>

- Windows Terminal is recommended.
- In the old console (conhost) the `▕█░` bars and braille (`⠋`, the logo) may show as boxes, and `--doctor` says so. Run with `AITOP_AMBIGUOUS=wide` (ASCII tables and bars; a few 1-column Unicode marks stay: the braille spinner and `⠿`, call tree `✓` `✗`, and subagent elapsed `◷`) or `NO_COLOR` (progress bar as `[#.]`) there.
- When antivirus or another aitop briefly holds a cache or summary file, replacing it is retried 3 times, 50ms apart.
- Works: Claude Code and Codex sessions, `--once`, `--json`, `--report`, `--doctor`, `--notify` and `--on-waiting`.
- `--on-waiting` runs through `%COMSPEC%` (usually `cmd.exe`) `/d /v:on /s /c` with no window, and `taskkill /T /F` ends it and its children.
- Inside the command, read values as `!AITOP_PROJECT!`, not `%AITOP_PROJECT%`: cmd reads `&`, `|` and `>` in a `%...%` value as part of the command, but not in a `!...!` value. A `!` in the command itself is read as a variable mark.
- The same goes for a `.bat` or `.cmd` file the hook calls: `%AITOP_PROJECT%` inside it is read as part of the script. Start it with `setlocal enabledelayedexpansion` and use `!AITOP_PROJECT!`, or write the hook in PowerShell and read `$env:AITOP_PROJECT`.
- Windows uses ACLs, not modes, so instead of the `chmod 600` check `onWaiting` in the config file is accepted only when the file (after following links) is under your profile (`%USERPROFILE%`, for example `%APPDATA%\aitop`), which other users cannot write by default. A config file elsewhere (say `XDG_CONFIG_HOME=C:\cfg`) has its `onWaiting` ignored, with a warning at start and in `--doctor`.
- Desktop notifications (`--notify`) show through Windows PowerShell, as on WSL.
- Running processes come from one PowerShell call (`Get-CimInstance Win32_Process`): ids, parents, command lines and start times. It takes about a second, so aitop waits for the first one and then refreshes it in the background every 5 seconds (8 second limit). `--doctor` shows the method and the time it took.
- Windows does not give other processes' working folders, so each Codex process (latest first) gets the most recently written session among those started after it, which follows `/new`. A process with none gets the latest log written after it started (a resumed session).
- Known limit: by times alone this cannot tell a session that just ended in another terminal from `/new`, so such a session may show as running for a while instead of a long-idle one. It corrects itself once the idle session writes again.
- A Claude Code session is ended when the process now holding its pid started after the session file was last written (pid reuse).
- If the PowerShell call fails 3 times in a row (or the first call fails), a Codex session counts as running while its log was written in the last 10 minutes, as before. It is retried after a minute.
- Cache, log and config live in `%LOCALAPPDATA%\aitop\cache`, `%LOCALAPPDATA%\aitop\state` and `%APPDATA%\aitop` unless `XDG_*` is set.

</details>

## License

[MIT](https://github.com/SejuneOh/aitop/blob/main/LICENSE)

Not affiliated with or endorsed by Anthropic, OpenAI or Google. Product names are trademarks of their owners.
