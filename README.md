# Taskboard

One window with your agents board (left), GitHub Actions and a terminal (right). Electron app for macOS.

## Files
- `main.js` – Electron main process: window, agent files, terminal (node-pty), GitHub Actions (gh CLI)
- `preload.js` – safe bridge between main.js and the page (`window.tb`)
- `index.html` – the whole interface (board, Actions panel, terminal tabs)
- `tb.js` – agent reporter: Claude Code hook (`tb.js hook`) and `taskboard post`
- `icon.png` – app icon
- `PRODUCT.md` – product context used by Impeccable
- `install-taskboard.sh` – one-step installer (builds ~/Applications/Taskboard.app, adds Claude Code hooks, adds the `taskboard` command)

## Run from source
```
npm install
npx electron .
```

## Install as an app
```
bash install-taskboard.sh
```

Agent cards are JSON files in `~/.taskboard/agents`. Needs Node.js and, for the Actions panel, the GitHub CLI (`gh auth login`).
