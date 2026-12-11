import * as vscode from 'vscode';
import path from 'node:path';
import { LibraryStore } from './store';
import { BookLibrary } from './library';
import { renderWebview } from './webview';
import { registerSidebar } from './sidebar';
import { OnlineLibrary } from './online/library';
import { disposeReplaceRuleWorker } from './online/replaceRules';
import { UpdateService } from './updates';
import { createReaderSession, errorMessage } from './readerHost';
import { DiagnosticLog, diagnosticError } from './diagnostics';
import { windowsReadingProgressSync } from './progressSync';
import { desktopShelfRoot, importShelfFrom } from './shelfSync';
import type { ShelfSyncResult } from '../shared/model';

let store: LibraryStore | undefined;
let onlineStore: OnlineLibrary | undefined;
let diagnostics: DiagnosticLog | undefined;
let shelfSyncInFlight: Promise<ShelfSyncResult> | undefined;
const searchSessions = new Set<() => void>();

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('VSRead');
  context.subscriptions.push(output);
  const log = diagnostics = new DiagnosticLog(context.logUri?.fsPath ?? path.join(context.globalStorageUri.fsPath, 'logs'), { output: line => output.appendLine(line) });
  log.write('info', 'extension.activate', { version: context.extension.packageJSON.version, ide: vscode.env.appName, ideVersion: vscode.version, node: process.versions.node, transport: 'node-http', proxyConfigured: !!vscode.workspace.getConfiguration('http').get('proxy') });
  const openLogs = async () => {
    await log.flush();
    try { await vscode.window.showTextDocument(vscode.Uri.file(log.filePath), { preview: true }); }
    catch (error) { output.show(); log.write('error', 'diagnostics.open_failed', diagnosticError(error)); }
  };
  // 先提供原生入口，书库初始化失败时仍能打开日志排查。
  registerSidebar(context);
  context.subscriptions.push(vscode.commands.registerCommand('vsread.openLogs', openLogs));
  log.write('info', 'sidebar.registered', { viewId: 'vsread.library.launcher' });
  const libraryStore = new LibraryStore(context.globalStorageUri.fsPath);
  let libraryError: string | undefined;
  try { await libraryStore.load(); store = libraryStore; }
  catch (error) { libraryError = `本地书库暂不可用：${errorMessage(error)}`; log.write('error', 'library.load_failed', diagnosticError(error)); }
  const requireLibrary = () => { if (libraryError) throw new Error(libraryError); };
  const library = new BookLibrary(libraryStore, path.join(context.extensionPath, 'dist', 'txtWorker.cjs'));
  const online = new OnlineLibrary(path.join(context.globalStorageUri.fsPath, 'online'), { log: log.write });
  let onlineError: string | undefined;
  try { await online.load(); onlineStore = online; }
  catch (error) { onlineError = `在线书库暂不可用：${errorMessage(error)}`; log.write('error', 'online.load_failed', diagnosticError(error)); }
  const updates = new UpdateService(context, { log: log.write });
  const progressSync = windowsReadingProgressSync(log.write);
  const canSyncFromDesktop = process.platform === 'win32' && context.globalStorageUri.scheme === 'file';
  let panel: vscode.WebviewPanel | undefined;
  let importing = false;
  let requestedView: 'online' | undefined;
  let requestedFocus: boolean | undefined;
  let focusMode = false;
  const setPanelFocus = (target: vscode.WebviewPanel, enabled: boolean) => {
    focusMode = enabled;
    target.title = enabled ? 'notes.txt' : 'VSRead · 青菜阅读';
    target.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', enabled ? 'file.svg' : 'vegetable.svg');
  };

  const importBooks = async (resource?: vscode.Uri): Promise<string | undefined> => {
    requireLibrary();
    if (importing) throw new Error('正在导入，请稍候');
    importing = true;
    try {
      // 资源管理器会传 URI；侧栏标题菜单可能传视图上下文，应走文件选择器。
      const selected = resource instanceof vscode.Uri ? [resource] : await vscode.window.showOpenDialog({
        canSelectMany: true, openLabel: '导入到 VSRead',
        filters: { '电子书': ['epub', 'txt', 'pdf'] },
      });
      if (!selected?.length) return undefined;
      let importedBookId: string | undefined;
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'VSRead · 正在导入本地书籍' }, async progress => {
        const failures: string[] = [];
        for (const uri of selected) {
          try {
            if (uri.scheme !== 'file') throw new Error('目前仅支持本地文件');
            progress.report({ message: path.basename(uri.fsPath), increment: 100 / selected.length });
            const book = await library.importFile(uri.fsPath);
            libraryStore.data.lastBookId = book.id;
            importedBookId = book.id;
          } catch (error) { failures.push(`${path.basename(uri.fsPath)}：${errorMessage(error)}`); }
        }
        if (importedBookId) await libraryStore.save();
        if (failures.length) void vscode.window.showErrorMessage(failures.join('\n'));
      });
      return importedBookId;
    } finally { importing = false; }
  };

  const syncFromDesktop = async (): Promise<ShelfSyncResult> => {
    if (shelfSyncInFlight) return shelfSyncInFlight;
    if (importing) throw new Error('正在导入，请稍候');
    importing = true;
    shelfSyncInFlight = importShelfFrom(desktopShelfRoot(), library, online, progressSync, log.write);
    try { return await shelfSyncInFlight; }
    finally { shelfSyncInFlight = undefined; importing = false; }
  };

  const configure = async (target: vscode.WebviewPanel) => {
    if (panel && panel !== target) panel.dispose();
    panel = target;
    let disposed = false;
    const panelDisposables: vscode.Disposable[] = [];
    const post = (payload: unknown) => {
      if (disposed) return Promise.resolve(false);
      return Promise.resolve(target.webview.postMessage(payload)).catch(() => false);
    };
    const session = createReaderSession({
      libraryStore, library, online, log, localError: libraryError, onlineError, sync: progressSync,
      platform: {
        initialView() {
          const initial = { initialView: requestedView, initialFocus: requestedFocus };
          requestedView = undefined; requestedFocus = undefined;
          return initial;
        },
        setFocus: enabled => setPanelFocus(target, enabled),
        openLogs,
        importBooks,
        syncFromDesktop: canSyncFromDesktop ? syncFromDesktop : undefined,
        async confirmRemove(title) {
          return await vscode.window.showWarningMessage(`从书架移除《${title}》及其阅读进度？原文件会保留。`, { modal: true }, '移除') === '移除';
        },
        async selectExportFile(fileName) {
          const destination = await vscode.window.showSaveDialog({
            saveLabel: '导出为 TXT',
            defaultUri: vscode.Uri.file(fileName),
            filters: { 'TXT 电子书': ['txt'] },
          });
          if (!destination) return undefined;
          if (destination.scheme !== 'file') throw new Error('目前仅支持导出到本地文件');
          return destination.fsPath;
        },
        updates,
      },
    });
    const stopSearches = session.stop;
    searchSessions.add(stopSearches);
    setPanelFocus(target, false);
    target.webview.options = {
      enableScripts: true,
      // 书籍通过 Host 消息读取，避免各 IDE 对 storage URI scheme 的授权差异。
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview')],
    };
    void vscode.commands.executeCommand('setContext', 'vsread.readerActive', target.active);
    panelDisposables.push(
      target.onDidChangeViewState(event => { void vscode.commands.executeCommand('setContext', 'vsread.readerActive', event.webviewPanel.active); }),
      target.onDidDispose(() => {
        disposed = true;
        stopSearches(); searchSessions.delete(stopSearches);
        if (panel === target) { panel = undefined; void vscode.commands.executeCommand('setContext', 'vsread.readerActive', false); }
        for (const disposable of panelDisposables.splice(0)) disposable.dispose();
      }),
    );
    panelDisposables.push(target.webview.onDidReceiveMessage(async (message: unknown) => {
      const response = await session.receive(message);
      if (response) await post(response);
    }));
    target.webview.html = await renderWebview(target.webview, context.extensionUri);
  };

  const show = async () => {
    if (panel) { panel.reveal(vscode.ViewColumn.Active); return panel; }
    const target = vscode.window.createWebviewPanel('vsread.reader', 'VSRead · 青菜阅读', vscode.ViewColumn.Active, { enableScripts: true });
    await configure(target);
    return target;
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('vsread.open', async () => { requestedView = undefined; await show(); }),
    vscode.commands.registerCommand('vsread.toggleFocusMode', async () => {
      if (panel) await panel.webview.postMessage({ event: 'focus', enabled: !focusMode });
      else { requestedFocus = true; setPanelFocus(await show(), true); }
    }),
    vscode.commands.registerCommand('vsread.sources', async () => {
      requestedView = 'online';
      const target = await show();
      await target.webview.postMessage({ event: 'navigate', view: 'online' });
    }),
    vscode.commands.registerCommand('vsread.checkUpdates', async () => {
      try {
        const status = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'VSRead · 检查更新' }, () => updates.check());
        const action = status.state === 'available' ? await vscode.window.showInformationMessage(status.message, '一键更新', '查看发布页') : await vscode.window.showInformationMessage(status.message);
        if (action === '一键更新') {
          const installed = await updates.install();
          const next = installed.state === 'installed' ? await vscode.window.showInformationMessage(installed.message, '重载窗口') : await vscode.window.showInformationMessage(installed.message);
          if (next === '重载窗口') { await Promise.all([store?.flush(), onlineStore?.flush(), log.flush()]); await updates.reload(); }
        } else if (action === '查看发布页') await updates.open();
      } catch (error) { void vscode.window.showErrorMessage(errorMessage(error)); }
    }),
    vscode.commands.registerCommand('vsread.configureUpdateToken', () => updates.auth('set')),
    vscode.commands.registerCommand('vsread.clearUpdateToken', () => updates.auth('clear')),
    vscode.commands.registerCommand('vsread.import', async (resource?: vscode.Uri) => {
      try {
        const importedBookId = await importBooks(resource);
        if (!importedBookId) return;
        const target = await show();
        await target.webview.postMessage({ event: 'library', library: libraryStore.data, openBookId: importedBookId });
      } catch (error) { void vscode.window.showErrorMessage(errorMessage(error)); }
    }),
    vscode.window.registerWebviewPanelSerializer('vsread.reader', { deserializeWebviewPanel: async target => { await configure(target); } }),
  );
  log.write('info', 'extension.ready', { localLibrary: !libraryError, onlineLibrary: !onlineError });
}

export async function deactivate(): Promise<void> {
  for (const stopSearches of searchSessions) stopSearches();
  searchSessions.clear();
  onlineStore?.cancelAllCacheJobs();
  disposeReplaceRuleWorker();
  await shelfSyncInFlight?.catch(() => undefined);
  await Promise.all([store?.flush(), onlineStore?.flush()]);
  await diagnostics?.flush();
}
