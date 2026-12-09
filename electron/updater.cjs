// Updates inside the app: a few seconds after start (and every few hours) the installed app checks the
// GitHub releases for a newer version, downloads it in the background and offers to restart. If the user
// says Later, it is installed the next time the app is closed. Only the installed app checks, not `npm run dev`.
const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');

const HOURS = 4;
let getWin = () => null;
let manual = false; // the user chose Help > Check for updates, so also say when there is nothing new
let downloaded = null; // version waiting to be installed

// A small log next to the app's settings, to see what happened if an update does not arrive.
function log(level, args) {
  try {
    const line = `${new Date().toISOString()} ${level} ${args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'update.log'), line);
  } catch { /* logging must never break the app */ }
}
const logger = { info: (...a) => log('info', a), warn: (...a) => log('warn', a), error: (...a) => log('error', a), debug: () => {} };

const box = (opts) => {
  const win = getWin();
  return win ? dialog.showMessageBox(win, { title: 'Plan3D', noLink: true, ...opts }) : dialog.showMessageBox({ title: 'Plan3D', noLink: true, ...opts });
};

async function offerRestart() {
  const { response } = await box({
    type: 'info',
    message: `Plan3D ${downloaded} is ready to install`,
    detail: `You have version ${app.getVersion()}. Restart now to update, or choose Later and it will be installed when you close Plan3D.`,
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  // Closing still asks to save unsaved changes first; cancelling there just leaves the update for later.
  if (response === 0) autoUpdater.quitAndInstall(true, true);
}

function check(byUser) {
  if (byUser) {
    if (downloaded) return offerRestart();
    manual = true;
  }
  autoUpdater.checkForUpdates().catch((e) => logger.error('check failed', e));
}

function setupUpdates(winGetter) {
  getWin = winGetter;
  if (!app.isPackaged) return;
  autoUpdater.logger = logger;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    if (manual) box({ type: 'info', message: `Plan3D ${info.version} is available`, detail: 'It is downloading in the background. You will be asked to restart when it is ready.' });
    manual = false;
  });
  autoUpdater.on('update-not-available', () => {
    if (manual) box({ type: 'info', message: 'Plan3D is up to date', detail: `You have the latest version, ${app.getVersion()}.` });
    manual = false;
  });
  autoUpdater.on('error', (e) => {
    logger.error('update error', e);
    if (manual) box({ type: 'warning', message: 'Could not check for updates', detail: 'Check your internet connection and try again later.' });
    manual = false;
  });
  autoUpdater.on('update-downloaded', (info) => {
    const first = !downloaded;
    downloaded = info.version;
    if (first) offerRestart();
  });

  setTimeout(() => check(false), 5000);
  setInterval(() => check(false), HOURS * 3600 * 1000);
}

function checkForUpdatesByUser() {
  if (!app.isPackaged) {
    box({ type: 'info', message: 'Updates work in the installed app', detail: 'This copy is running from the source code, so it does not update itself.' });
    return;
  }
  check(true);
}

module.exports = { setupUpdates, checkForUpdatesByUser };
