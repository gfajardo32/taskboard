#!/usr/bin/env node
// Taskboard agent reporter.
//   tb.js hook                 Claude Code hook: reads the hook event JSON on stdin and updates that session's card.
//   tb.js post --id x ...      Any agent: create or update a card (see `taskboard help`).
const fs = require("fs"), path = require("path"), os = require("os");
const DIR = path.join(os.homedir(), ".taskboard", "agents");
fs.mkdirSync(DIR, { recursive: true });
const now = () => new Date().toISOString();
const clean = id => String(id || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const file = id => path.join(DIR, id + ".json");
function load(id) { try { return JSON.parse(fs.readFileSync(file(id), "utf8")); } catch { return null; } }
function save(id, a) { a.updatedAt = now(); const f = file(id), t = f + "." + process.pid + ".tmp"; fs.writeFileSync(t, JSON.stringify(a, null, 1)); fs.renameSync(t, f); }
function note(a, msg) { if (!msg) return; a.notes = [...(a.notes || []), { t: now(), msg: String(msg).replace(/\s+/g, " ").slice(0, 220) }].slice(-15); }
const short = (s, n = 90) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const base = p => p ? path.basename(String(p)) : "";

function gitBranch(dir) {
  try {
    for (let d = dir; d && d !== path.dirname(d); d = path.dirname(d)) {
      const g = path.join(d, ".git");
      if (!fs.existsSync(g)) continue;
      let head = path.join(g, "HEAD");
      if (fs.statSync(g).isFile()) { const m = fs.readFileSync(g, "utf8").match(/gitdir:\s*(.+)/); if (m) head = path.join(path.resolve(d, m[1].trim()), "HEAD"); }
      const h = fs.readFileSync(head, "utf8").trim();
      return h.startsWith("ref:") ? h.replace(/^ref:\s*refs\/heads\//, "") : h.slice(0, 7);
    }
  } catch {}
  return "";
}

function describeTool(name, i = {}) {
  switch (name) {
    case "Bash": return "Running: " + short(i.description || i.command, 80);
    case "Edit": case "MultiEdit": case "NotebookEdit": return "Editing " + base(i.file_path || i.notebook_path);
    case "Write": return "Writing " + base(i.file_path);
    case "Read": return "Reading " + base(i.file_path);
    case "Grep": return "Searching for " + short(i.pattern, 50);
    case "Glob": return "Finding files " + short(i.pattern, 50);
    case "WebFetch": return "Reading " + short(i.url, 70);
    case "WebSearch": return "Searching the web: " + short(i.query, 60);
    case "Task": case "Agent": return "Delegating: " + short(i.description || i.prompt, 70);
    default: {
      const m = /^mcp__(.+?)__(.+)$/.exec(name || "");
      return m ? `Using ${m[2].replace(/_/g, " ")} (${m[1].replace(/_/g, " ")})` : "Using " + (name || "a tool");
    }
  }
}

function hook(ev) {
  const sid = ev.session_id; if (!sid) return;
  const id = "cc-" + clean(sid).slice(0, 16);
  const cwd = ev.cwd || process.cwd();
  let a = load(id);
  const evn = ev.hook_event_name;
  if (!a) {
    if (evn !== "UserPromptSubmit" && evn !== "PreToolUse") return; // only show sessions that are doing something
    a = { name: base(cwd) || "Claude Code", surface: "Claude Code", startedAt: now(), notes: [] };
  }
  a.cwd = cwd; a.branch = gitBranch(cwd) || a.branch || "";
  if (evn === "UserPromptSubmit") {
    const p = String(ev.prompt || "").trim();
    if (p) { a.task = short(p, 300); note(a, "You: " + short(p, 160)); }
    a.status = "working"; a.step = "Thinking…"; delete a.progress; delete a.todos;
  } else if (evn === "PreToolUse") {
    const i = ev.tool_input || {};
    a.status = "working";
    if (ev.tool_name === "TodoWrite" && Array.isArray(i.todos) && i.todos.length) {
      const done = i.todos.filter(t => t.status === "completed").length;
      a.progress = Math.round(done / i.todos.length * 100);
      a.todos = i.todos.map(t => ({ c: short(t.content, 120), s: t.status })).slice(0, 30);
      const cur = i.todos.find(t => t.status === "in_progress");
      a.step = cur ? short(cur.activeForm || cur.content, 100) : `${done} of ${i.todos.length} tasks done`;
    } else {
      a.step = describeTool(ev.tool_name, i);
      if (["Bash", "Edit", "MultiEdit", "Write", "Task", "Agent", "WebFetch", "WebSearch"].includes(ev.tool_name)) note(a, a.step);
    }
  } else if (evn === "Notification") {
    a.status = "waiting"; a.step = short(ev.message || "Waiting for you", 140); note(a, a.step);
  } else if (evn === "Stop") {
    a.status = "done"; a.step = "Finished. Waiting for your next message"; note(a, "Finished its turn");
  } else if (evn === "SessionEnd") {
    a.status = "done"; a.step = "Session ended"; a.ended = true; note(a, "Session ended");
  } else return;
  save(id, a);
}

function post(argv) {
  const o = {};
  for (let k = 0; k < argv.length; k++) {
    const m = /^--([a-z]+)$/.exec(argv[k]);
    if (m) { o[m[1]] = argv[k + 1] ?? ""; k++; }
  }
  if (!o.id && !o.name) { help(); process.exit(1); }
  const id = clean(o.id || o.name);
  const a = load(id) || { startedAt: now(), notes: [] };
  if (o.name) a.name = short(o.name, 80); else a.name = a.name || id;
  if (o.task) a.task = short(o.task, 300);
  if (o.step) a.step = short(o.step, 160);
  if (o.surface) a.surface = short(o.surface, 30);
  if (o.status) a.status = ({ needs: "waiting", "needs-you": "waiting", stuck: "blocked", finished: "done" })[o.status] || o.status;
  if (!["working", "waiting", "blocked", "done"].includes(a.status)) a.status = "working";
  if (o.progress !== undefined && o.progress !== "") a.progress = Math.max(0, Math.min(100, Number(o.progress) || 0));
  if (a.status === "done" && o.progress === undefined && a.progress !== undefined) a.progress = 100;
  if (o.link && /^https:\/\//.test(o.link)) a.link = o.link;
  if (o.cwd) a.cwd = o.cwd;
  note(a, o.note || (o.status ? `Status: ${a.status}` : ""));
  save(id, a);
  if (o.remove !== undefined) fs.rmSync(file(id), { force: true });
}
function help() {
  console.log(`Post an agent's status to Taskboard:
  taskboard post --id ID --name "Name" --status working|waiting|blocked|done \\
                 --task "What it was asked to do" --step "What it's doing now" \\
                 [--progress 0-100] [--surface Cowork|"Claude Code"|Chat] [--note "log line"] [--link https://…]
Run it again with the same --id to update the card. Claude Code sessions on this Mac report automatically.`);
}

const mode = process.argv[2];
if (mode === "hook") {
  let buf = ""; const done = () => { try { hook(JSON.parse(buf || "{}")); } catch {} process.exit(0); };
  process.stdin.setEncoding("utf8"); process.stdin.on("data", d => buf += d); process.stdin.on("end", done);
  setTimeout(done, 1500);
} else if (mode === "post") post(process.argv.slice(3));
else help();
