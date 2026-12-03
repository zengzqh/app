const { app, BrowserWindow, protocol, ipcMain, dialog, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([{ scheme: 'webdav-app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function validUrl(raw) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 http / https 地址');
  return url;
}
function authHeaders(opts, extra = {}) {
  const result = { ...extra };
  if (opts.username || opts.password) result.Authorization = `Basic ${Buffer.from(`${opts.username}:${opts.password}`, 'utf8').toString('base64')}`;
  return result;
}
function safeName(name) { return String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '') || 'download'; }
function destination(dirUrl, name) {
  const url = validUrl(dirUrl);
  url.pathname = url.pathname.replace(/\/*$/, '/') + encodeURIComponent(safeName(name));
  return url.href;
}
async function checked(response) {
  if (!response.ok) throw new Error(`服务器返回 ${response.status}`);
  return response;
}
function progressStream(sender, name, total) {
  let done = 0;
  return new Transform({ transform(chunk, enc, cb) {
    done += chunk.length;
    if (!sender.isDestroyed()) sender.send('dav:progress', { name, done, total });
    cb(null, chunk);
  } });
}
function httpFetch(url, options = {}) { return fetch(validUrl(url), { ...options, redirect: options.method && options.method !== 'GET' ? 'error' : 'follow' }); }

app.whenReady().then(async () => {
  const root = path.join(app.getAppPath(), 'out');
  protocol.handle('webdav-app', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'local') return new Response('Not found', { status: 404 });
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Bad request', { status: 400 }); }
    const target = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!target.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(target).toString());
  });
  const window = new BrowserWindow({ width: 1100, height: 800, minWidth: 400, minHeight: 500, title: 'WebDAV 管家', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('webdav-app://local/')) event.preventDefault(); });
  const handle = (name, fn) => ipcMain.handle(name, (event, opts) => {
    if (event.sender !== window.webContents || !event.senderFrame.url.startsWith('webdav-app://local/')) throw new Error('Invalid sender');
    return fn(event, opts);
  });
  handle('dav:request', async (_, opts) => {
    if (!['PROPFIND', 'MKCOL', 'DELETE', 'MOVE'].includes(opts.method)) throw new Error('不支持的请求');
    const r = await httpFetch(opts.url, { method: opts.method, headers: authHeaders(opts, opts.headers), body: opts.body });
    return { status: r.status, body: await r.text() };
  });
  handle('dav:upload', async (event, opts) => {
    const picked = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'] });
    if (picked.canceled) return { count: 0 };
    for (const file of picked.filePaths) {
      const size = (await fs.promises.stat(file)).size;
      const body = fs.createReadStream(file).pipe(progressStream(event.sender, path.basename(file), size));
      await checked(await httpFetch(destination(opts.dirUrl, path.basename(file)), { method: 'PUT', headers: authHeaders(opts, { 'Content-Length': String(size), 'Content-Type': 'application/octet-stream' }), body, duplex: 'half' }));
    }
    return { count: picked.filePaths.length };
  });
  handle('dav:download', async (_, opts) => {
    const result = await dialog.showSaveDialog(window, { defaultPath: path.join(app.getPath('downloads'), safeName(opts.fileName)) });
    if (result.canceled || !result.filePath) throw new Error('已取消下载');
    const r = await checked(await httpFetch(opts.url, { headers: authHeaders(opts) }));
    await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(result.filePath));
    return { location: result.filePath };
  });
  handle('dav:remote', async (event, opts) => {
    const source = await checked(await httpFetch(opts.sourceUrl));
    let name = opts.name;
    if (!name) { try { name = decodeURIComponent(validUrl(opts.sourceUrl).pathname.split('/').pop() || 'download'); } catch { name = 'download'; } }
    name = safeName(name);
    const total = source.headers.has('content-encoding') ? 0 : Number(source.headers.get('content-length')) || 0;
    let size = 0;
    const counter = new Transform({ transform(chunk, enc, cb) { size += chunk.length; if (!event.sender.isDestroyed()) event.sender.send('dav:progress', { name, done: size, total }); cb(null, chunk); } });
    const body = Readable.fromWeb(source.body).pipe(counter);
    const headers = authHeaders(opts, { 'Content-Type': source.headers.get('content-type') || 'application/octet-stream' });
    if (total) headers['Content-Length'] = String(total);
    await checked(await httpFetch(destination(opts.dirUrl, name), { method: 'PUT', headers, body, duplex: 'half' }));
    return { name, size };
  });
  await window.loadURL('webdav-app://local/');
});
app.on('window-all-closed', () => app.quit());
