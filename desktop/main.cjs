const { app, BrowserWindow, net, protocol, session, shell } = require('electron');
const { join, normalize, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const DIST = join(__dirname, '..', 'dist');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(() => {
  app.setAppUserModelId('app.elbgleis');
  protocol.handle('app', (req) => {
    const path = normalize(join(DIST, decodeURIComponent(new URL(req.url).pathname)));
    if (path !== DIST + sep && !path.startsWith(DIST + sep)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path === DIST + sep ? join(DIST, 'index.html') : path).href);
  });
  const allowed = ['geolocation', 'notifications', 'clipboard-sanitized-write', 'screen-wake-lock'];
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(allowed.includes(permission)));
  // Alarme müssen auch bei minimiertem Fenster pünktlich kommen, daher keine Drosselung.
  const win = new BrowserWindow({ width: 1240, height: 820, minWidth: 360, minHeight: 560, autoHideMenuBar: true, backgroundColor: '#0f1113', webPreferences: { backgroundThrottling: false, sandbox: true } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
  void win.loadURL('app://elbgleis/');
});
app.on('window-all-closed', () => app.quit());
