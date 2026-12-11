// Electron main process: window, menus and file dialogs.
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');
const { setupUpdates, checkForUpdatesByUser } = require('./updater.cjs');

// Serve the built app from app://plan3d/ so module workers (detection, PDF) work reliably.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);
const DIST = path.join(__dirname, '..', 'dist');

let win;
// Unsaved changes in the window (reported by the page), and whether it may now close without asking.
let unsaved = false;
let closing = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#14161a',
    title: 'Plan3D',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Closing with unsaved changes: offer to save them first.
  win.on('close', (e) => {
    if (closing || !unsaved) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'Plan3D',
      message: 'Save changes to this project before closing?',
      detail: 'Your changes will be lost if you don\u2019t save them.',
      buttons: ['Save', 'Don\u2019t save', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 0) win.webContents.send('menu', 'save-and-close'); // the page saves, then asks to close
    else if (choice === 1) { closing = true; win.close(); }
  });
  win.on('closed', () => { win = null; unsaved = false; closing = false; });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadURL('app://plan3d/index.html');

  const send = (ch) => () => win.webContents.send('menu', ch);
  const menu = Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'New drawing…', accelerator: 'CmdOrCtrl+N', click: send('new-drawing') },
        { label: 'Open floor plan…', accelerator: 'CmdOrCtrl+O', click: send('open') },
        { label: 'Open project…', accelerator: 'CmdOrCtrl+Shift+O', click: send('open-project') },
        { label: 'Open IFC model…', click: send('open-ifc') },
        { label: 'Save project', accelerator: 'CmdOrCtrl+S', click: send('save-project') },
        { label: 'Save project as…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-project-as') },
        { type: 'separator' },
        { label: 'Export 3D model (GLB)…', accelerator: 'CmdOrCtrl+E', click: send('export-glb') },
        { label: 'Export BIM model (IFC)…', accelerator: 'CmdOrCtrl+Shift+E', click: send('export-ifc') },
        { label: 'Save 3D screenshot (PNG)…', accelerator: 'CmdOrCtrl+P', click: send('export-png') },
        { label: 'Print plan / save as PDF…', accelerator: 'CmdOrCtrl+Shift+P', click: send('export-pdf') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      label: 'Help',
      submenu: [
        { label: 'Check for updates…', click: () => checkForUpdatesByUser() },
        { type: 'separator' },
        { label: `Plan3D version ${app.getVersion()}`, enabled: false },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

ipcMain.handle('open-plan', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open floor plan',
    properties: ['openFile'],
    filters: [{ name: 'Floor plans', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'pdf'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  const data = await fs.readFile(p);
  return { name: path.basename(p), data: new Uint8Array(data) };
});

ipcMain.handle('open-project', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open project',
    properties: ['openFile'],
    filters: [{ name: 'Plan3D project', extensions: ['plan3d'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  projectFiles.add(path.resolve(p));
  return { text: await fs.readFile(p, 'utf8'), path: p };
});

// An IFC model to turn into a drawing: read as text (IFC files are STEP text).
ipcMain.handle('open-ifc', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open IFC model',
    properties: ['openFile'],
    filters: [{ name: 'IFC model', extensions: ['ifc'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  return { name: path.basename(p), text: await fs.readFile(p, 'utf8') };
});

ipcMain.on('set-unsaved', (_e, v) => { unsaved = !!v; });
ipcMain.on('set-throttling', (_e, v) => { if (win) win.webContents.setBackgroundThrottling(v); });
ipcMain.on('close-now', () => { if (win) { closing = true; win.close(); } });

// Projects the user picked in an Open or Save dialog: only these can be saved to again without asking.
const projectFiles = new Set();
ipcMain.handle('write-project', async (_e, { filePath, data }) => {
  const p = path.resolve(String(filePath || ''));
  if (!projectFiles.has(p) || !/\.plan3d$/i.test(p)) throw new Error('Choose where to save first');
  await fs.writeFile(p, data);
  return p;
});

ipcMain.handle('save-file', async (_e, { defaultName, filters, data }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters });
  if (r.canceled || !r.filePath) return null;
  await fs.writeFile(r.filePath, typeof data === 'string' ? data : Buffer.from(data));
  if (/\.plan3d$/i.test(r.filePath)) projectFiles.add(path.resolve(r.filePath));
  return r.filePath;
});

// Print an HTML document (the plan sheets) to PDF and save it.
ipcMain.handle('save-pdf', async (_e, { html, defaultName, pageSize }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  // Through a temporary file: large plans are too long for a data: URL.
  const tmp = path.join(app.getPath('temp'), `plan3d-print-${process.pid}-${Date.now()}.html`);
  await fs.writeFile(tmp, html, 'utf8');
  const pw = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await pw.loadFile(tmp);
    const pdf = await pw.webContents.printToPDF({ pageSize, landscape: true, printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
    await fs.writeFile(r.filePath, pdf);
    return r.filePath;
  } finally {
    pw.destroy();
    fs.unlink(tmp).catch(() => {});
  }
});

// After the graphics process crashes, Chromium stops giving the page 3D for a while; Plan3D is nothing without
// its 3D view, so let it start 3D again (the view rebuilds itself when its drawing surface is lost).
app.disableDomainBlockingFor3DAPIs();
// Crashes of the graphics or page process go to plan3d.log in the app's data folder, to find their cause later.
app.on('child-process-gone', (_e, d) => {
  const line = `${new Date().toISOString()} ${d.type} process gone: ${d.reason} (exit code ${d.exitCode})${d.name ? ` ${d.name}` : ''}\n`;
  require('fs').appendFile(path.join(app.getPath('userData'), 'plan3d.log'), line, () => {});
});
app.on('render-process-gone', (_e, _wc, d) => {
  const line = `${new Date().toISOString()} page process gone: ${d.reason} (exit code ${d.exitCode})\n`;
  require('fs').appendFile(path.join(app.getPath('userData'), 'plan3d.log'), line, () => {});
});

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(DIST, rel || 'index.html'));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  setupUpdates(() => win);
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
