# Taskboard v2 build spec

This spec is for Claude Code running the **delegate** skill. Claude plans and verifies.
**Codex writes the code** (`delegate.sh heavy` for logic, `delegate.sh light` for routine
edits if light coding is set to Codex). Work one milestone at a time, in order. After each
milestone: run the checks listed, review `git diff`, then stop and tell Guido what changed
before starting the next one. Delegates never commit; Guido commits.

Repo: `gfajardo32/taskboard` (public). Base files in this folder are the current working
Taskboard (Electron): `main.js`, `preload.js`, `index.html`, `tb.js`, `install-taskboard.sh`
(installer with an embedded base64 tar payload of the app files), `PRODUCT.md`.

## Goal
Turn Taskboard into the GUI for claude-delegate:
1. A **chat panel** (the main surface) with Claude Code running headless as the backend.
   Messages go to Claude, Claude uses the delegate skill, and work goes to Gemini, Codex or
   Claude subagents.
2. Every delegated job appears on the **board** as a live card and moves lanes by its real
   result.
3. Board cards are **editable** and can be **reordered and moved freely** between lanes.
4. Keep the **GitHub Actions** panel and the **terminal** as they are.
5. **Updates through GitHub Releases** (public repo, no token needed).
6. The GUI is **optional** in claude-delegate's setup, and can be installed later.

## Contracts that must not break
- `window.tb` preload API names and the element IDs that existing code uses. Add new API,
  don't rename old.
- Agent card files: JSON in `~/.taskboard/agents/<id>.json`, written atomically (tmp + rename).
  Fields so far: `name task step status(working|waiting|blocked|done) progress surface cwd
  branch link notes[] todos[] startedAt updatedAt`. New fields allowed: `order`, `role`, `model`,
  `source` ("chat" | "hook" | "manual" | "post").
- `tb.js hook` and `taskboard post` keep working exactly as now.
- Palette and feel from PRODUCT.md: neutral near-black, no purple, dense, VS Code-like.
- Bash 3.2 for any shell script (macOS default). No em dashes in UI text.

## Milestone 1: layout (Codex: light)
- Three resizable columns: **Chat** (left, default 34%), **Board** (middle), **Side**
  (right, Actions over Terminal, as now). Reuse the existing splitter code; store widths in
  localStorage like `left`/`top` today.
- Toggle buttons in the title bar: Chat (Cmd+L also focuses the input), Board (Cmd+J),
  Side (Cmd+B, existing). At least one of Chat/Board must stay visible.
- Update PRODUCT.md "Brand Commitments": layout is now Chat | Board | Side.
- Check: app starts (`npx electron .`), columns resize and collapse, terminal still fits.

## Milestone 2: chat backend in main.js (Codex: heavy)
Spawn Claude Code headless per message:
```
claude -p "<text>" --output-format stream-json --verbose --include-partial-messages
  [--resume <sessionId>] [--model <model>] --permission-mode acceptEdits
  --allowedTools <list> --append-system-prompt "<GUIDE>"
```
- `cwd` = the chat's project folder. `env` = process.env plus `TASKBOARD_CHAT=1`.
- Binary: `process.env.TASKBOARD_CLAUDE_BIN || "claude"` (tests point this at a fake).
- Spawn with `detached: true` so Stop can kill the whole process group (`process.kill(-pid)`).
- Read stdout as NDJSON (buffer partial lines). Forward each parsed object to the renderer
  as `chat:event` with the chat id. Forward stderr lines as `{type:"stderr", text}`.
  On exit send `{type:"exit", code}`.
- Event shapes to handle (ignore unknown types, never crash on bad lines):
  - `{"type":"system","subtype":"init","session_id","model",...}`: save `session_id`.
  - `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text"}}}`: live text.
  - `{"type":"assistant","message":{"content":[{type:"text",text}|{type:"tool_use",id,name,input}]}}`
  - `{"type":"user","message":{"content":[{type:"tool_result",tool_use_id,content,is_error}]}}`
    (`content` may be a string or an array of `{type:"text",text}`).
  - `{"type":"result","subtype","is_error","result","session_id","num_turns","duration_ms"}`
- Permission modes (setting in the chat header):
  - **Delegate** (default): `Read Glob Grep Edit Write TodoWrite Task Bash(bash:*)
    Bash(git status:*) Bash(git diff:*) Bash(git log:*)`
  - **Full**: the list above plus `Bash`.
  - Never use `bypassPermissions` or `--dangerously-skip-permissions`.
  - When a tool_result says permission was denied, show it in chat as a notice: "Claude
    needed permission for <tool>. Switch to Full, or run it in the terminal."
- GUIDE (append-system-prompt): "You are running inside Taskboard. Use the delegate skill
  for coding, reviews and images: route work through its delegate.sh. Verify with git diff
  and tests. Keep replies short."
- Model: chat header select `default | opus | sonnet | haiku`; initial value =
  `ORCHESTRATOR_MODEL` from `~/.claude/delegate.conf` (parse key=value lines, ignore others;
  never `source`/eval the file). Omit `--model` for `default`.
- IPC: `chat:send {chatId, text, cwd, sessionId, model, mode}` -> returns `{ok}` or `{error}`;
  `chat:stop {chatId}`; event channel `chat:event (chatId, obj)`. One running process per
  chat; refuse `send` while one runs.
- Folder picker: `chat:pickFolder` -> `dialog.showOpenDialog({properties:["openDirectory"]})`.
- Chat history: `userData/chats/<chatId>.json` = `{cwd, sessionId, model, mode, messages[]}`,
  saved after each turn. IPC `chat:list`, `chat:load`, `chat:save`, `chat:delete`.
- `tb.js hook`: if `process.env.TASKBOARD_CHAT === "1"`, exit without writing (the chat
  makes its own cards, so the session must not show twice).
- Check: `test/fake-claude.js` (Milestone 6) drives a full turn; Stop kills it mid-stream.

## Milestone 3: chat UI (Codex: heavy)
- Header: folder button (shows basename, full path on hover), model select, mode select,
  New chat, chat history dropdown.
- Message list: user bubbles; assistant text rendered with a small safe markdown subset
  (escape first, then fenced code, inline code, bold, italic, lists, links opened via
  `tb.open` for https only). Live streaming text from `text_delta`.
- Tool activity as compact rows under the assistant message, e.g.
  `Codex · heavy · running`, `Gemini · light · done`, `Read main.js`, expandable to show
  the command and the first 40 lines of the result.
- Footer after each turn: turns, duration. Errors from `result.is_error` or exit code != 0
  shown as a red notice with the last stderr lines.
- Input: textarea, Enter sends, Shift+Enter newline, Up arrow on empty input recalls the
  last message. Stop button while running (Esc also stops).
- No folder chosen: input disabled with "Choose a project folder to start".
- Check: renders long code blocks without layout shift; Stop works; reopening the app
  restores the last chat.

## Milestone 4: delegated jobs on the board (Codex: heavy)
In main.js, watch the same stream:
- `tool_use` name `Bash` whose `input.command` matches
  `/delegate\.sh\s+(light|heavy|read|review|image)\b/`:
  - Agent from delegate.conf: light/read -> `LIGHT_AGENT`, heavy -> `HEAVY_AGENT`,
    review -> `REVIEW_AGENT`, image -> `IMAGE_AGENT` (defaults: gemini, codex, codex, codex).
    Model from the matching `*_MODEL`.
  - Card id `dg-<first 12 chars of tool_use id, cleaned>`, `name` = "Gemini" | "Codex" |
    "Claude subagent", `role`, `model`, `surface` = role label, `task` = the quoted
    prompt from the command (first 300 chars), `step` = "Running", `status` = working,
    `cwd` = chat folder, `source` = "chat", note "Started by chat".
- `tool_use` name `Task` or `Agent`: card for a Claude subagent with `input.description`,
  `input.model` if present.
- Matching `tool_result`: get the exit code from the text (`/exit code[: ]+(\d+)/i`) or
  `is_error` (-> 1) or 0. Map:
  `0` done "Finished"; `3` blocked "Codex out of usage" + reset time if in the text;
  `7` blocked "Gemini can't write here: folder not in agy trustedWorkspaces";
  `5` blocked "Role turned off in delegate settings";
  `10` done "Handed to a Claude subagent"; `124` blocked "Timed out"; other blocked
  "Failed (exit N)". Add the last 3 non-empty output lines as notes.
- An orchestrator card per chat: id `chat-<chatId>`, name "Claude", surface "Orchestrator",
  working while a turn runs, done after `result`, blocked if the turn errored.
- Stop pressed: mark every running card from that chat blocked "Stopped by you".
- Check with the fake Claude: one light, one heavy, one image with exit 3, one Task ->
  four cards land in the right lanes with the right labels.

## Milestone 5: editable, freely movable cards (Codex: light)
- Drawer fields become editable in place: name, task (textarea), step, progress (0-100
  slider, "none" clears it), surface. Save on blur/Enter via `tb.saveAgent`. Manual edits
  add a note "Edited by hand".
- Reorder within a lane and move between lanes by drag. Show a 2px drop line where the card
  will land. On drop, write `order` (0..n) for every card in the target lane.
- Sort: cards with `order` first by `order`, then cards without by `updatedAt` desc.
- Keyboard: with a card focused, Alt+Up/Down reorders, Alt+Left/Right moves lanes.
- Check: order survives app restart; hook updates to a card keep its manual position.

## Milestone 6: tests (Codex: light)
- `test/fake-claude.js`: reads the prompt argv; emits a realistic stream-json turn for
  scenarios picked by keywords in the prompt (`light`, `heavy`, `limit`, `task`, `slow`,
  `crash`, `deny`). Prints the init line with a fixed session id. `slow` sleeps between
  events so Stop can be tested.
- `test/run.js` (plain node, no framework): unit-tests the NDJSON parser (split lines,
  junk lines), the delegate.conf parser, the command matcher, the exit-code mapping, and
  card sorting. `npm test` runs it.
- Check: `npm test` passes.

## Milestone 7: updates through GitHub Releases (Codex: heavy)
Release side:
- `scripts/build-installer.sh`: makes `dist/install-taskboard.sh` from
  `scripts/installer-template.sh` + a base64 `tar czf` payload of the app files
  (`package.json main.js preload.js index.html tb.js icon.png PRODUCT.md`), and
  `dist/SHA256SUMS`. Split the current installer into the template (everything above
  `__PAYLOAD__`).
- `.github/workflows/release.yml`: on push of tag `v*`, ubuntu-latest, check the tag
  matches `package.json` version, run `npm test`, run the build script, then
  `gh release create "$TAG" dist/install-taskboard.sh dist/SHA256SUMS --generate-notes`
  using the built-in `GITHUB_TOKEN` (`permissions: contents: write`). No personal token.
App side (main.js):
- On start (after 10 s), every 6 h, and from the menu item "Check for Updates…": GET
  `https://api.github.com/repos/gfajardo32/taskboard/releases/latest` with
  `User-Agent: Taskboard`. Auth header only if a token is available:
  1) `gh auth token` (if gh is installed and signed in), else
  2) macOS Keychain `security find-generic-password -s taskboard-github -w`, else none.
  Never log the token.
- Compare `tag_name` (strip `v`) with `app.getVersion()` (numeric semver compare). If newer,
  send `update:available {version, notes, url}` to the renderer: show a slim banner
  "Taskboard vX is available" with Update and Later.
- Update: download the `install-taskboard.sh` and `SHA256SUMS` assets to
  `os.tmpdir()`, verify sha256 (refuse on mismatch), then spawn
  `bash <file> --update` detached and quit the app. The installer reopens the app.
- Installer `--update`: skip all questions and the hooks step, keep `~/.taskboard/agents`.
- Check: point the URL at a local JSON fixture via `TASKBOARD_UPDATE_URL` to test the
  banner and a checksum mismatch.

## Milestone 8: installer for the public (Codex: light)
- Bundle id `io.github.gfajardo32.taskboard` (not the LSU one).
- Ask before adding Claude Code hooks ("Show your other Claude Code sessions on the board
  too? [Y/n]"); `--update` and `--yes` skip the question (keep current choice).
- `--uninstall`: remove the app bundle, the `taskboard` command and our hook entries
  (only entries containing `.taskboard/tb.js`), keep agent cards unless `--purge`.
- README: what it is, screenshot placeholder, install, update, uninstall, privacy note
  (everything stays local; only GitHub API calls for Actions and updates).

## Milestone 9: optional GUI in claude-delegate (separate repo, Codex: light)
In `gfajardo32/claude-delegate`:
- `setup.sh` interactive flow, after tools: "Install the Taskboard app too (chat + board
  GUI, macOS)? [y/N]". Default No, so the skill works alone.
- `setup.sh --gui`: install it later. Both download the latest release's
  `install-taskboard.sh` + `SHA256SUMS` from `gfajardo32/taskboard`, verify, run it.
  macOS only: on other systems print that the GUI is macOS-only and stop.
- `setup.sh --check` gains an info line `GUI: installed | not installed` (never an error).
- SKILL.md unchanged except one line: the skill works the same with or without the GUI.
- README: "Optional GUI" section.
- Bump plugin version.
