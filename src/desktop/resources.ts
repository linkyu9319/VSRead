import { net, protocol } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const scheme = 'vsread';
const origin = `${scheme}://reader`;
export const READER_URL = `${origin}/index.html`;

protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const readerCsp = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob:", "font-src 'self' data: blob:", "connect-src 'self' data: blob:",
  "worker-src 'self' blob:", "frame-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');

export function registerReaderResources(root: string): void {
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const file = url.pathname.slice(1);
    // 只服务随软件发布的前端资源。书籍与用户数据始终经已校验的书籍 ID 读取。
    const isAsset = /^(?:index\.html|reader\.js|(?:assets|pdf)\/(?:[\w-]+\/)*[\w.-]+)$/.test(file);
    if (request.method !== 'GET' || url.host !== 'reader' || !isAsset || file.split('/').some(part => part === '.' || part === '..')) {
      return new Response(null, { status: 404 });
    }
    try {
      const asset = await net.fetch(pathToFileURL(path.join(root, file)).href);
      if (file !== 'index.html') return asset;
      const headers = new Headers(asset.headers);
      headers.set('Content-Security-Policy', readerCsp);
      return new Response(asset.body, { status: asset.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
