import { shell } from 'electron';
import type { UpdateStatus } from '../shared/online';
import { RELEASES_URL, releaseStatus, requestLatestRelease } from '../extension/updates';
import { isRecord } from '../shared/validation';

export function desktopUpdates(currentVersion: string) {
  let releaseUrl = RELEASES_URL;
  const unavailable = (message: string): UpdateStatus => ({ state: 'unavailable', currentVersion, message });
  return {
    async check(): Promise<UpdateStatus> {
      try {
        const response = await requestLatestRelease();
        const status = releaseStatus(currentVersion, response, false);
        if (status.state === 'unavailable') return status;
        const { assets } = JSON.parse(response.body);
        const assetName = `vsread-desktop-${status.latestVersion}-win32-${process.arch}.exe`;
        if (!Array.isArray(assets) || !assets.some(asset => isRecord(asset) && asset.name === assetName)) {
          return unavailable('最新 GitHub 发布暂未提供适用于本机的 Windows 桌面包。');
        }
        releaseUrl = status.releaseUrl ?? RELEASES_URL;
        return status.state === 'available' ? { ...status, message: `发现 Windows 桌面版 ${status.latestVersion}` } : status;
      } catch {
        return unavailable('无法连接 GitHub，请检查网络连接后重试。');
      }
    },
    async open(): Promise<void> { await shell.openExternal(releaseUrl); },
  };
}
