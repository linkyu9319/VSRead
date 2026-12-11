import { build, context } from 'esbuild';
import { build as viteBuild } from 'vite';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { validateManifest } from './validate-manifest.mjs';
import './licenses.mjs';

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
validateManifest(manifest);
const desktop = process.argv.includes('--desktop');
const webviewDir = desktop ? 'dist/desktop/webview' : 'dist/webview';

const options = {
  entryPoints: { extension: 'src/extension/extension.ts', txtWorker: 'src/extension/txtWorker.ts' },
  bundle: true, platform: 'node', target: 'node18', format: 'cjs', outdir: 'dist',
  outExtension: { '.js': '.cjs' }, external: ['vscode'], sourcemap: true,
};
if (desktop) {
  await build({
    ...options,
    entryPoints: { main: 'src/desktop/main.ts', preload: 'src/desktop/preload.ts', txtWorker: 'src/extension/txtWorker.ts' },
    outdir: 'dist/desktop', external: ['electron', 'vscode'], sourcemap: false,
  });
  await viteBuild({ build: { outDir: '../../' + webviewDir } });
  await cp('media/desktop-icon.png', 'dist/desktop/icon.png');
  await writeFile('dist/desktop/package.json', JSON.stringify({
    name: 'vsread-desktop', productName: 'VSRead Desktop', version: manifest.version, main: 'main.cjs', license: manifest.license,
  }, null, 2) + '\n');
} else if (process.argv.includes('--watch')) {
  const host = await context(options);
  await host.watch();
  await viteBuild({ build: { watch: {} } });
} else {
  await build(options);
  await viteBuild();
}
// PDF 的字体、CMap 与 WASM 随阅读器分发，离线机器也能正常排版。
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await mkdir(webviewDir + '/pdf/' + directory, { recursive: true });
  await cp('node_modules/pdfjs-dist/' + directory, webviewDir + '/pdf/' + directory, { recursive: true });
}
