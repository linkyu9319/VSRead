import { createRequire } from 'node:module';
import { cp } from 'node:fs/promises';
import path from 'node:path';

if (process.platform !== 'win32') throw new Error('请在 Windows 上构建便携版。');

const require = createRequire(import.meta.url);
const { Arch, Platform, build } = require('electron-builder');
const arch = Arch[process.arch];
if (arch !== Arch.x64 && arch !== Arch.arm64) throw new Error(`不支持的 Windows 构建架构：${process.arch}`);
const certificateSha1 = process.env.VSREAD_WINDOWS_CERT_THUMBPRINT?.replace(/\s/g, '');
if (certificateSha1 && !/^[a-f0-9]{40}$/i.test(certificateSha1)) throw new Error('Windows 签名证书指纹格式无效');
if (certificateSha1 && process.env.WIN_CSC_LINK) throw new Error('请选择一种 Windows 签名证书配置');
const signExecutable = Boolean(certificateSha1 || process.env.WIN_CSC_LINK);

const appDir = path.resolve('dist', 'desktop');
await cp('LICENSE', path.join(appDir, 'LICENSE'));
await cp('media/licenses/THIRD_PARTY_LICENSES.txt', path.join(appDir, 'THIRD_PARTY_LICENSES.txt'));

await build({
  targets: Platform.WINDOWS.createTarget('portable', arch),
  publish: 'never',
  config: {
    appId: 'VSRead.Desktop',
    productName: 'VSRead Desktop',
    electronVersion: require('electron/package.json').version,
    electronDist: path.dirname(require('electron')),
    asar: false,
    npmRebuild: false,
    forceCodeSigning: signExecutable,
    // 构建阶段已打包运行依赖，避免把工作区的 node_modules 重复装入便携版。
    files: ['**/*', '!node_modules/**'],
    directories: { app: appDir, output: path.resolve('dist', 'windows') },
    win: {
      executableName: 'VSRead',
      artifactName: 'vsread-desktop-${version}-win32-${arch}.${ext}',
      icon: path.resolve('media', 'desktop-icon.png'),
      signExecutable,
      ...(signExecutable ? { signtoolOptions: {
        ...(certificateSha1 ? { certificateSha1 } : {}), signingHashAlgorithms: ['sha256'],
      } } : {}),
    },
    // 每次启动独立解包，避免再次双击时清理正在使用的运行时目录。
    portable: { requestExecutionLevel: 'user', unpackDirName: false },
  },
});
