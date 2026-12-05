// Taskboard: Claude agents board + GitHub Actions + terminal, in one window.
const { app, BrowserWindow, ipcMain, shell, session, nativeImage, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile, execFileSync } = require("child_process");

app.setName("Taskboard");
const ICON = path.join(__dirname, "icon.png");

/* Apps opened from the Dock get a bare PATH: borrow the login shell's so gh, brew, node etc. are found. */
function loadShellEnv() {
  const sh = process.env.SHELL || "/bin/zsh";
  try {
    const out = execFileSync(sh, ["-ilc", "printf '__TB__%s__TB__' \"$PATH\""], { timeout: 5000, encoding: "utf8" });
    const m = out.match(/__TB__(.*)__TB__/);
    if (m && m[1]) process.env.PATH = m[1];
  } catch {}
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".local/bin")];
  for (const p of extra) if (!process.env.PATH.split(":").includes(p)) process.env.PATH += ":" + p;
}
loadShellEnv();

/* ---------------- window ---------------- */
const stateFile = () => path.join(app.getPath("userData"), "window.json");
function loadBounds() { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return null; } }
function saveBounds(win) { try { fs.writeFileSync(stateFile(), JSON.stringify(win.getBounds())); } catch {} }

let win = null;
function createWindow() {
  const b = loadBounds() || { width: 1600, height: 1000 };
  win = new BrowserWindow({
    ...b, minWidth: 720, minHeight: 480,
    title: "Taskboard",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 13 },
    backgroundColor: "#111111",
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      sandbox: false,
    },
  });
  win.loadFile(path.join(__dirname, "index.html"));
  win.on("close", () => saveBounds(win));
  win.on("closed", () => { win = null; killAll(); });
}

/* ---------------- agents (local files written by tb.js) ---------------- */
const AGENTS = path.join(os.homedir(), ".taskboard", "agents");
fs.mkdirSync(AGENTS, { recursive: true });
const AID = /^[a-z0-9_-]{1,60}$/;
function readAgents() {
  const out = [];
  for (const f of fs.readdirSync(AGENTS)) {
    if (!f.endsWith(".json")) continue;
    const id = f.slice(0, -5), fp = path.join(AGENTS, f);
    try {
      const a = JSON.parse(fs.readFileSync(fp, "utf8"));
      // tidy: finished cards older than 3 days go away on their own
      if (a.status === "done" && Date.now() - Date.parse(a.updatedAt || 0) > 3 * 864e5) { fs.rmSync(fp, { force: true }); continue; }
      out.push({ ...a, id });
    } catch {}
  }
  return out;
}
let agentTimer = null;
function pushAgents() { clearTimeout(agentTimer); agentTimer = setTimeout(() => win?.webContents.send("agents", readAgents()), 120); }
try { fs.watch(AGENTS, pushAgents); } catch {}
setInterval(pushAgents, 30000);
ipcMain.handle("agents:list", () => readAgents());
ipcMain.handle("agents:save", (_e, id, data) => {
  if (!AID.test(id)) return false;
  const fp = path.join(AGENTS, id + ".json");
  let a = {}; try { a = JSON.parse(fs.readFileSync(fp, "utf8")); } catch {}
  a = { ...a, ...data, updatedAt: new Date().toISOString() };
  const t = fp + ".tmp"; fs.writeFileSync(t, JSON.stringify(a, null, 1)); fs.renameSync(t, fp);
  return true;
});
ipcMain.handle("agents:remove", (_e, id) => { if (AID.test(id)) fs.rmSync(path.join(AGENTS, id + ".json"), { force: true }); return true; });
ipcMain.on("badge", (_e, n) => { if (process.platform === "darwin") app.dock.setBadge(n ? String(n) : ""); });

/* ---------------- terminal (node-pty) ---------------- */
let pty = null;
try { pty = require("node-pty"); } catch (e) { console.error("node-pty failed to load:", e); }
const ptys = new Map(); let nextId = 1;
function killAll() { for (const p of ptys.values()) { try { p.kill(); } catch {} } ptys.clear(); }

ipcMain.handle("pty:spawn", (_e, { cols, rows }) => {
  if (!pty) return { error: "The terminal module didn't load. Re-run the installer." };
  const shellPath = process.env.SHELL || "/bin/zsh";
  const p = pty.spawn(shellPath, ["-l"], {
    name: "xterm-256color", cols: cols || 80, rows: rows || 24, cwd: os.homedir(),
    env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Taskboard" },
  });
  const id = nextId++;
  ptys.set(id, p);
  p.onData(d => win?.webContents.send("pty:data", id, d));
  p.onExit(({ exitCode }) => { ptys.delete(id); win?.webContents.send("pty:exit", id, exitCode); });
  return { id, shell: path.basename(shellPath) };
});
ipcMain.on("pty:write", (_e, id, data) => ptys.get(id)?.write(data));
ipcMain.on("pty:resize", (_e, id, cols, rows) => { try { ptys.get(id)?.resize(Math.max(2, cols), Math.max(1, rows)); } catch {} });
ipcMain.on("pty:kill", (_e, id) => { try { ptys.get(id)?.kill(); } catch {} ptys.delete(id); });

/* ---------------- GitHub Actions (gh CLI) ---------------- */
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function gh(args) {
  return new Promise(res => execFile("gh", args, { timeout: 25000, maxBuffer: 20e6, env: process.env },
    (err, stdout, stderr) => res({ code: err ? (err.code === "ENOENT" ? "ENOENT" : (err.code || 1)) : 0, stdout, stderr })));
}
function summarizeJobs(jobs) {
  const n = jobs.length, done = jobs.filter(j => j.status === "completed").length;
  const j = jobs.find(j => j.status === "in_progress") || jobs.find(j => j.status !== "completed");
  if (!j) return null;
  const steps = j.steps || [];
  const s = steps.find(s => s.status === "in_progress") || steps.find(s => s.status !== "completed");
  return { job: j.name, step: s ? s.name : null, stepNo: s ? s.number : null, stepCount: steps.length,
           stepsDone: steps.filter(s => s.status === "completed").length, jobNo: done + 1, jobCount: n };
}
ipcMain.handle("gh:runs", async (_e, pinned) => {
  const v = await gh(["--version"]);
  if (v.code === "ENOENT") return { state: "nogh" };
  let repos = (Array.isArray(pinned) ? pinned : []).filter(r => REPO_RE.test(r));
  let source = "pinned";
  if (!repos.length) {
    source = "recent";
    const r = await gh(["api", "user/repos?sort=pushed&per_page=6", "--jq", ".[].full_name"]);
    if (r.code !== 0) return /auth|log ?in|token/i.test(r.stderr) ? { state: "noauth" } : { state: "error", message: r.stderr.trim().slice(0, 200) };
    repos = r.stdout.split("\n").map(s => s.trim()).filter(s => REPO_RE.test(s));
  }
  const lists = await Promise.all(repos.map(async repo => {
    const r = await gh(["run", "list", "-R", repo, "-L", "4", "--json",
      "databaseId,displayTitle,workflowName,headBranch,event,status,conclusion,createdAt,updatedAt,url"]);
    if (r.code !== 0) return [];
    try { return JSON.parse(r.stdout).map(x => ({ ...x, repo })); } catch { return []; }
  }));
  const rank = x => x.status === "in_progress" ? 0 : x.status !== "completed" ? 1 : 2;
  const runs = lists.flat().sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 20);
  await Promise.all(runs.filter(x => x.status === "in_progress").map(async x => {
    const r = await gh(["run", "view", String(x.databaseId), "-R", x.repo, "--json", "jobs"]);
    try { x.progress = summarizeJobs(JSON.parse(r.stdout).jobs || []); } catch {}
  }));
  return { state: "ok", source, repos, runs };
});

ipcMain.on("open-external", (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

/* ---------------- app ---------------- */
app.whenReady().then(() => {
  if (process.platform === "darwin" && fs.existsSync(ICON)) app.dock.setIcon(nativeImage.createFromPath(ICON));
  const tpl = [
    { role: "appMenu" },
    { role: "editMenu" },
    { label: "View", submenu: [
      { label: "Find Agent", accelerator: "CmdOrCtrl+F", click: () => win?.webContents.send("cmd", "find") },
      { label: "Refresh Workflows", accelerator: "CmdOrCtrl+R", click: () => win?.webContents.send("cmd", "refresh-wf") },
      { label: "Toggle Side Panel", accelerator: "CmdOrCtrl+B", click: () => win?.webContents.send("cmd", "toggle-side") },
      { label: "Focus Terminal", accelerator: "Ctrl+`", click: () => win?.webContents.send("cmd", "focus-term") },
      { label: "New Terminal", accelerator: "Ctrl+Shift+`", click: () => win?.webContents.send("cmd", "new-term") },
      { type: "separator" }, { role: "toggleDevTools" }, { role: "togglefullscreen" },
    ]},
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on("window-all-closed", () => { killAll(); app.quit(); });
