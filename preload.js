const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tb", {
  spawn: (cols, rows) => ipcRenderer.invoke("pty:spawn", { cols, rows }),
  write: (id, data) => ipcRenderer.send("pty:write", id, data),
  resize: (id, cols, rows) => ipcRenderer.send("pty:resize", id, cols, rows),
  kill: id => ipcRenderer.send("pty:kill", id),
  onData: fn => ipcRenderer.on("pty:data", (_e, id, d) => fn(id, d)),
  onExit: fn => ipcRenderer.on("pty:exit", (_e, id, code) => fn(id, code)),
  runs: pinned => ipcRenderer.invoke("gh:runs", pinned),
  open: url => ipcRenderer.send("open-external", url),
  onCmd: fn => ipcRenderer.on("cmd", (_e, c) => fn(c)),
  agents: () => ipcRenderer.invoke("agents:list"),
  onAgents: fn => ipcRenderer.on("agents", (_e, list) => fn(list)),
  saveAgent: (id, data) => ipcRenderer.invoke("agents:save", id, data),
  removeAgent: id => ipcRenderer.invoke("agents:remove", id),
  badge: n => ipcRenderer.send("badge", n),
});
