// The desktop app is a window onto the live game. It loads the same site the browser does, so accounts, squads and the
// shared war map are the same, and a push to main reaches everybody the next time they start it (or press F5).
const { app, BrowserWindow, Menu, session, shell } = require('electron');
const path = require('path');
const GAME = process.env.VP_URL || 'https://vanguard-protocol.pages.dev/';
const HOME = new URL(GAME).origin;
const ours = u => { try { return new URL(u).origin === HOME; } catch (e) { return false; } };

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('force_high_performance_gpu');
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
function open() {
  win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 540, backgroundColor: '#0b0a12', title: 'Vanguard Protocol', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.on('page-title-updated', e => e.preventDefault());
  const wc = win.webContents;
  wc.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return;
    if (k.key === 'F11' || (k.key === 'Enter' && k.alt)) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (k.key === 'F5') { load(); e.preventDefault(); }
  });
  // links to anywhere else open in the browser, never inside the game
  wc.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => { if (!ours(url)) { e.preventDefault(); if (/^https:/.test(url)) shell.openExternal(url); } });
  wc.on('did-fail-load', (e, code, text, url, main) => { if (main && code !== -3 && ours(url)) win.loadFile(path.join(__dirname, 'offline.html')); });
  load();
}
function load() { win.loadURL(GAME, { extraHeaders: 'pragma: no-cache\n' }).catch(() => {}); }

app.whenReady().then(() => {
  const OK = ['pointerLock', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock'];
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(OK.includes(p) && ours(wc.getURL())));
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);   // no menu, so Ctrl+W while crouch-walking can't close the game
  open();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
