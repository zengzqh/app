// Run from the unpacked project root, before the static Next build.
const fs = require('node:fs');
function replace(file, before, after) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(before)) throw new Error(`Expected source not found: ${file}`);
  fs.writeFileSync(file, text.replace(before, after));
}
replace('src/lib/backend/index.ts', 'return Capacitor.isNativePlatform() ? nativeBackend : webBackend;', 'return nativeBackend;');
replace('src/plugins/webdav.ts', 'export const WebDav = registerPlugin<WebDavPlugin>("WebDav");', 'export const WebDav = (globalThis as unknown as { desktopWebDav: WebDavPlugin }).desktopWebDav;');
replace('src/components/App.tsx', '() => Capacitor.isNativePlatform(),', '() => true,');
replace('src/lib/backend/native.ts', '已保存到 手机「下载」文件夹', '已保存到所选位置');
