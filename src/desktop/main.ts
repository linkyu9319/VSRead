import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell, type IpcMainEvent } from 'electron';
import { access, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BookLibrary } from '../extension/library';
import { LibraryStore } from '../extension/store';
import { OnlineLibrary } from '../extension/online/library';
import { disposeReplaceRuleWorker } from '../extension/online/replaceRules';
import { DiagnosticLog, diagnosticError } from '../extension/diagnostics';
import { createReaderSession, errorMessage } from '../extension/readerHost';
import { windowsReadingProgressSync } from '../extension/progressSync';
import { emptyShelfSync } from '../extension/shelfSync';
import { DESKTOP_PREPARE_CLOSE, DESKTOP_READY_TO_CLOSE, DESKTOP_REPLY, DESKTOP_REQUEST } from '../shared/desktop';
import { DEFAULT_SETTINGS, type ShelfSyncResult } from '../shared/model';
import { READER_URL, registerReaderResources } from './resources';
import { desktopUpdates } from './updates';
import { syncIdeShelf } from './ideShelf';

const appTitle = 'VSRead · 青菜阅读';
const windowTitle = '文档预览';
const usesCaptionOverlay = process.platform === 'win32';
const captionOverlay = () => nativeTheme.shouldUseDarkColors
  ? { height: 36, color: '#202733', symbolColor: '#dce5f1' }
  : { height: 36, color: '#edf1f6', symbolColor: '#344357' };
app.setName('VSRead Desktop');
app.setAppUserModelId('VSRead.Desktop');
const userDataDir = app.commandLine.getSwitchValue('user-data-dir');
if (userDataDir) app.setPath('userData', path.resolve(userDataDir));

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start).catch(error => {
  dialog.showErrorBox(appTitle, `桌面阅读器暂时无法打开。\n${errorMessage(error)}`);
  app.exit(1);
});

async function start(): Promise<void> {
  Menu.setApplicationMenu(null);
  registerReaderResources(path.join(__dirname, 'webview'));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));

  const directory = app.getPath('userData');
  const log = new DiagnosticLog(path.join(directory, 'diagnostics'));
  const libraryStore = new LibraryStore(directory, { ...DEFAULT_SETTINGS, theme: 'light' });
  const library = new BookLibrary(libraryStore, path.join(__dirname, 'txtWorker.cjs'));
  const online = new OnlineLibrary(path.join(directory, 'online'), { log: log.write });
  const [localLoad, onlineLoad] = await Promise.allSettled([libraryStore.load(), online.load()]);
  const loadError = (result: PromiseSettledResult<unknown>, name: string, event: string) => {
    if (result.status === 'fulfilled') return undefined;
    log.write('error', event, diagnosticError(result.reason));
    return `${name}暂不可用。${errorMessage(result.reason)}`;
  };

  const window = new BrowserWindow({
    title: windowTitle, width: 1240, height: 860, minWidth: 720, minHeight: 520,
    show: false, backgroundColor: '#e4e8ef', icon: path.join(__dirname, 'icon.png'),
    ...(usesCaptionOverlay ? { titleBarStyle: 'hidden', titleBarOverlay: captionOverlay() } as const : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  });
  if (usesCaptionOverlay) {
    const updateCaption = () => window.setTitleBarOverlay(captionOverlay());
    nativeTheme.on('updated', updateCaption);
    window.on('closed', () => nativeTheme.removeListener('updated', updateCaption));
  }
  window.once('ready-to-show', () => window.show());
  window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-frame-navigate', event => {
    if (event.url !== 'about:blank' && event.url !== 'about:srcdoc' && !event.url.startsWith('blob:vsread://reader/')) event.preventDefault();
  });
  app.on('second-instance', () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  let importing = false;
  let shelfSyncInFlight: Promise<ShelfSyncResult> | undefined;
  const progressSync = windowsReadingProgressSync(log.write);
  const importMarker = path.join(directory, 'ide-shelf-imported');
  const reader = createReaderSession({
    libraryStore, library, online, log, sync: progressSync,
    localError: loadError(localLoad, '本地书库', 'library.load_failed'),
    onlineError: loadError(onlineLoad, '在线书库', 'online.load_failed'),
    platform: {
      initialView: () => ({}),
      setFocus: enabled => window.setTitle(enabled ? '专注阅读' : windowTitle),
      async openLogs() {
        await log.flush();
        const error = await shell.openPath(log.filePath);
        if (error) throw new Error(`无法打开诊断日志。${error}`);
      },
      async importBooks() {
        if (importing) throw new Error('正在导入，请稍候');
        importing = true;
        try {
          const picked = await dialog.showOpenDialog(window, {
            title: '导入到青菜阅读', buttonLabel: '导入', properties: ['openFile', 'multiSelections'],
            filters: [{ name: '电子书', extensions: ['txt', 'epub', 'pdf'] }],
          });
          if (picked.canceled) return undefined;
          const failures: string[] = [];
          let importedBookId: string | undefined;
          for (const file of picked.filePaths) {
            try { importedBookId = (await library.importFile(file)).id; }
            catch (error) { failures.push(`${path.basename(file)}：${errorMessage(error)}`); }
          }
          if (importedBookId) {
            libraryStore.data.lastBookId = importedBookId;
            await libraryStore.save();
          }
          if (failures.length) void dialog.showMessageBox(window, { type: 'error', message: '部分书籍导入失败', detail: failures.join('\n') });
          return importedBookId;
        } finally { importing = false; }
      },
      async syncFromIde(onlyWhenEmpty) {
        if (onlyWhenEmpty && (libraryStore.data.books.length || online.listBooks().length)) return emptyShelfSync();
        if (shelfSyncInFlight) return shelfSyncInFlight;
        if (importing) throw new Error('正在导入，请稍候');
        importing = true;
        shelfSyncInFlight = (async () => {
          if (onlyWhenEmpty && await access(importMarker).then(() => true, () => false)) return emptyShelfSync();
          const result = await syncIdeShelf(process.env.APPDATA || app.getPath('appData'), library, online, progressSync, log.write);
          // 首次引导只执行一次，手动删除的书籍不会在下次启动时又被自动加入。
          if (result.local || result.online) {
            await writeFile(importMarker, '').catch(error => log.write('warn', 'shelf.ide_marker_failed', diagnosticError(error)));
          }
          return result;
        })();
        try { return await shelfSyncInFlight; }
        finally { shelfSyncInFlight = undefined; importing = false; }
      },
      async confirmRemove(title) {
        const answer = await dialog.showMessageBox(window, {
          type: 'warning', buttons: ['取消', '移除'], defaultId: 0, cancelId: 0,
          message: `从书架移除《${title}》及其阅读进度？`, detail: '原文件会保留。',
        });
        return answer.response === 1;
      },
      async selectExportFile(fileName) {
        const picked = await dialog.showSaveDialog(window, {
          title: '导出为 TXT', buttonLabel: '导出', defaultPath: path.join(app.getPath('documents'), fileName),
          filters: [{ name: 'TXT 电子书', extensions: ['txt'] }],
        });
        return picked.canceled ? undefined : picked.filePath;
      },
      updates: desktopUpdates(app.getVersion()),
    },
  });

  // EPUB 使用子 frame。文件对话框和数据请求仅接受应用主 frame 的消息。
  const fromReader = (event: IpcMainEvent) => event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame && event.senderFrame?.url === READER_URL;
  ipcMain.on(DESKTOP_REQUEST, async (event, message: unknown) => {
    if (!fromReader(event)) return;
    const response = await reader.receive(message);
    if (response && !window.isDestroyed()) window.webContents.send(DESKTOP_REPLY, response);
  });

  let closing = false;
  let rendererFlushed: (() => void) | undefined;
  ipcMain.on(DESKTOP_READY_TO_CLOSE, event => { if (fromReader(event)) rendererFlushed?.(); });
  const flushRenderer = async () => {
    if (window.isDestroyed() || window.webContents.getURL() !== READER_URL) return;
    await new Promise<void>(resolve => {
      const timeout = setTimeout(() => rendererFlushed?.(), 3000);
      rendererFlushed = () => { clearTimeout(timeout); rendererFlushed = undefined; resolve(); };
      window.webContents.send(DESKTOP_PREPARE_CLOSE);
    });
  };
  const shutdown = async () => {
    // 原生窗口关闭前先保存渲染层防抖队列，再等待两个书库持久化。
    await flushRenderer();
    reader.stop();
    online.cancelAllCacheJobs();
    disposeReplaceRuleWorker();
    await shelfSyncInFlight?.catch(() => undefined);
    await Promise.allSettled([libraryStore.flush(), online.flush(), log.flush()]);
  };
  app.on('before-quit', event => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    void shutdown().finally(() => app.exit());
  });
  window.on('close', event => { event.preventDefault(); app.quit(); });

  log.write('info', 'desktop.ready', { version: app.getVersion(), electron: process.versions.electron, node: process.versions.node });
  await window.loadURL(READER_URL);
}
