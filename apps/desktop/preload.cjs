const { contextBridge, ipcRenderer } = require("electron");

// Narrow, explicit bridge between the web UI and the desktop shell.
// - printPdf: the renderer supplies the exact styled HTML export and the main
//   process prints it with Chromium so CSS matches the HTML output.
// - license*: the desktop license gate (activation, status, deactivation).
contextBridge.exposeInMainWorld("cvplus", {
  isDesktop: true,
  printPdf: (payload) => ipcRenderer.invoke("cvplus:print-pdf", payload),
  licenseStatus: () => ipcRenderer.invoke("cvplus:license-status"),
  licenseActivate: (key) => ipcRenderer.invoke("cvplus:license-activate", key),
  licenseDeactivate: () => ipcRenderer.invoke("cvplus:license-deactivate"),
  licenseRetry: () => ipcRenderer.invoke("cvplus:license-retry"),
  licenseOpen: (target) => ipcRenderer.invoke("cvplus:license-open", target),
  onLicenseChange: (listener) => {
    const wrapped = (_event, snapshot) => listener(snapshot);
    ipcRenderer.on("cvplus:license-changed", wrapped);
    return () => ipcRenderer.removeListener("cvplus:license-changed", wrapped);
  },
});
