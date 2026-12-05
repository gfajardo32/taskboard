# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
One person: Guido, a developer and CSC peer advisor at LSU. Taskboard stays open on his Mac all day while several Claude agents (mostly Claude Code sessions) and GitHub Actions workflows run. He glances at it between tasks rather than reading it closely.

## Product Purpose
A single desktop window that answers "what needs me right now?" across his AI agents, his repos' CI, and his shell. Success is never missing an agent that is waiting for permission or blocked, and never switching apps to check a workflow.

## Positioning
Claude Code sessions report themselves automatically through hooks, so the board reflects real agent state (prompt, current tool, plan progress, permission waits) without any manual updates or sign-in.

## Operating Context
- Electron app (Taskboard.app) built from this folder; renderer is index.html, main process main.js, preload.js bridge.
- Agent cards are JSON files in ~/.taskboard/agents written by tb.js (Claude Code hooks and `taskboard post`).
- GitHub data comes from the gh CLI; the terminal is node-pty + xterm.js running his login zsh.
- Used alongside VS Code, iTerm and Claude Code on macOS.

## Capabilities and Constraints
- Agents board with lanes Working / Needs you / Blocked / Done, card detail drawer (plan, activity log, open folder in terminal), drag between lanes, search, manual cards, notifications and Dock badge for agents that need him.
- GitHub Actions panel: in-progress and recent runs, current job and step with progress, pinned repos.
- Terminal panel with tabs.
- Element IDs and the `tb` preload API are contracts between files; design changes must keep them working.

## Brand Commitments
- Layout is binding: VS Code feel, agents board on the left (about 75%), Actions and terminal stacked on the right, resizable panels.
- Palette is binding: neutral near-black, no purple or warm tint.

## Product Principles
1. What needs Guido comes first: waiting and blocked agents must be unmissable at a glance.
2. Quiet by default: steady states (working, done) recede; only change and attention draw the eye.
3. Native tool, not a web page: dense, precise, keyboard-friendly, at home next to VS Code.
4. Real state only: show what agents and workflows actually reported, never invented progress.
