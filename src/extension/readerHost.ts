import { rename, writeFile } from 'node:fs/promises';
import type { BookLibrary } from './library';
import type { LibraryStore } from './store';
import type { OnlineLibrary } from './online/library';
import { AggregateSearchManager } from './online/aggregateSearch';
import { diagnosticError, type DiagnosticLog } from './diagnostics';
import { windowsReadingProgressSync, type ReadingProgressSync } from './progressSync';
import { isRecord, normalizeSettings, validateProgress } from '../shared/validation';
import type { OpenBook, Requests, RpcRequest, RpcResponse, ShelfSyncResult, TextEncoding } from '../shared/model';
import type { OnlineSearchResult, UpdateInstallResult, UpdateStatus } from '../shared/online';

export interface ReaderPlatform {
  initialView(): Pick<Requests['init']['result'], 'initialView' | 'initialFocus'>;
  setFocus(enabled: boolean): void;
  openLogs(): Promise<void>;
  importBooks(): Promise<string | undefined>;
  syncFromIde?(onlyWhenEmpty: boolean): Promise<ShelfSyncResult>;
  syncFromDesktop?(): Promise<ShelfSyncResult>;
  confirmRemove(title: string): Promise<boolean>;
  selectExportFile(fileName: string): Promise<string | undefined>;
  updates: {
    check(): Promise<UpdateStatus>;
    install?(): Promise<UpdateInstallResult>;
    reload?(): Promise<void>;
    open(): Promise<void>;
    auth?(action: 'set' | 'clear'): Promise<void>;
  };
}

const localMethods = new Set(['init', 'import', 'shelf.syncFromIde', 'shelf.syncFromDesktop', 'open', 'text', 'text.search', 'binary', 'progress', 'settings', 'metadata', 'encoding', 'pin', 'remove']);

export function createReaderSession({ libraryStore, library, online, log, platform, localError, onlineError, sync = windowsReadingProgressSync(log.write) }: {
  libraryStore: LibraryStore;
  library: BookLibrary;
  online: OnlineLibrary;
  log: DiagnosticLog;
  platform: ReaderPlatform;
  localError?: string;
  onlineError?: string;
  sync?: ReadingProgressSync;
}) {
  const { updates } = platform;
  const searches = new AggregateSearchManager(online);
  let singleSearch: AbortController | undefined;

  const librarySnapshot = async () => {
    const data = libraryStore.data;
    const books = sync ? await Promise.all(data.books.map(async book => ({ ...book, progress: await sync.local({ ...book }) }))) : data.books;
    return { ...data, books };
  };

  const openBook = async (id: unknown, restoreSharedProgress = true): Promise<OpenBook> => {
    const book = library.book(id);
    if (sync && restoreSharedProgress) {
      const { progress } = book;
      const shared = await sync.local({ ...book });
      if (book.progress === progress) book.progress = shared;
    }
    libraryStore.data.lastBookId = book.id;
    await libraryStore.save();
    return { book, ...(book.format === 'txt' ? { textIndex: await library.textIndex(book) } : {}) };
  };

  return {
    stop() { searches.cancelAll(); singleSearch?.abort(); },
    // 所有 Webview 输入均视为不可信：只接受已导入书籍的 ID，从不接收文件路径。
    async receive(message: unknown): Promise<RpcResponse | undefined> {
      if (!isRecord(message) || typeof message.id !== 'string' || message.id.length > 100 || typeof message.method !== 'string') return;
      const request = message as unknown as RpcRequest;
      const started = Date.now();
      const traced = /^(online\.(search|searchAll\.(start|cancel)|add|open|chapter|cache|cacheAll\.(start|cancel))|sources\.(import|builtin\.add)|updates\.(install|reload))$/.test(request.method);
      if (traced) log.write('info', 'rpc.start', { method: request.method, requestId: request.id });
      try {
        const args = isRecord(request.args) ? request.args : {};
        // 加载失败时禁止用默认空书库覆盖原始文件。
        if (localError && localMethods.has(request.method)) throw new Error(localError);
        // 在线数据损坏只影响在线功能，本地文件阅读仍可正常使用。
        if (onlineError && (request.method.startsWith('sources.') || request.method.startsWith('online.') || request.method.startsWith('replaceRules.'))) throw new Error(onlineError);
        let result: unknown;
        switch (request.method) {
          case 'init': {
            const initialView = platform.initialView();
            result = { ...await librarySnapshot(), ...initialView, ...(platform.syncFromDesktop ? { canSyncFromDesktop: true } : {}) };
            break;
          }
          case 'focus': {
            if (typeof args.enabled !== 'boolean') throw new Error('专注模式参数无效');
            platform.setFocus(args.enabled);
            break;
          }
          case 'diagnostics.open': await platform.openLogs(); break;
          case 'import': { const importedBookId = await platform.importBooks(); result = { ...libraryStore.data, ...(importedBookId ? { importedBookId } : {}) }; break; }
          case 'shelf.syncFromIde': {
            if (!platform.syncFromIde) throw new Error('请在桌面版同步 IDE 书架');
            if (onlineError) throw new Error(onlineError);
            const report = await platform.syncFromIde(args.onlyWhenEmpty === true);
            result = { report, library: await librarySnapshot() };
            break;
          }
          case 'shelf.syncFromDesktop': {
            if (!platform.syncFromDesktop) throw new Error('请在同一台 Windows 电脑的 IDE 中同步桌面书架');
            if (onlineError) throw new Error(onlineError);
            const report = await platform.syncFromDesktop();
            result = { report, library: await librarySnapshot() };
            break;
          }
          case 'open': result = await openBook(args.id); break;
          case 'text': result = await library.text(library.book(args.id), args.part); break;
          case 'text.search': result = await library.searchText(library.book(args.id), args.query); break;
          case 'binary': result = await library.binary(library.book(args.id), args.offset); break;
          case 'progress': {
            const book = library.book(args.id);
            book.progress = validateProgress(args.progress, book.format);
            const snapshot = { ...book };
            await libraryStore.save();
            await sync?.local(snapshot);
            break;
          }
          case 'settings': libraryStore.data.settings = normalizeSettings(request.args); await libraryStore.save(); break;
          case 'metadata': {
            const book = library.book(args.id);
            if (typeof args.title === 'string' && args.title.trim()) book.title = args.title.trim().slice(0, 300);
            if (typeof args.author === 'string') book.author = args.author.trim().slice(0, 300);
            if (typeof args.cover === 'string' && args.cover.length < 2_000_000 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(args.cover)) book.cover = args.cover;
            await libraryStore.save();
            break;
          }
          case 'encoding': {
            const book = library.book(args.id);
            if (book.format !== 'txt' || typeof args.encoding !== 'string') throw new Error('编码选择无效');
            await library.prepareText(book, args.encoding as TextEncoding);
            book.progress = undefined;
            await libraryStore.save();
            result = await openBook(book.id, false);
            break;
          }
          case 'pin': {
            const book = library.book(args.id);
            if (typeof args.pinned !== 'boolean') throw new Error('置顶状态无效');
            book.pinned = args.pinned || undefined;
            await libraryStore.save();
            result = libraryStore.data;
            break;
          }
          case 'remove': {
            const book = library.book(args.id);
            if (await platform.confirmRemove(book.title)) await library.remove(book.id);
            result = libraryStore.data;
            break;
          }
          case 'sources.list': result = online.listSources(); break;
          case 'sources.builtin.list': result = online.listBuiltinSources(); break;
          case 'sources.builtin.add': result = await online.addBuiltinSource(requiredString(args.id)); break;
          case 'sources.import': result = await online.importSources({ json: optionalString(args.json), url: optionalString(args.url) }); break;
          case 'sources.toggle': result = await online.toggleSource(requiredString(args.id), args.enabled === true); break;
          case 'sources.remove': result = await online.removeSource(requiredString(args.id)); break;
          case 'online.list': {
            const books = online.listBooks();
            result = sync ? await Promise.all(books.map(book => sync.online(book))) : books;
            break;
          }
          case 'online.search': {
            searches.cancelAll(); singleSearch?.abort();
            const controller = singleSearch = new AbortController();
            try { result = await online.search(requiredString(args.sourceId), requiredString(args.query), args.page as number, controller.signal); }
            finally { if (singleSearch === controller) singleSearch = undefined; }
            break;
          }
          case 'online.searchAll.start': {
            if (!Array.isArray(args.sourceIds) || !args.sourceIds.every(id => typeof id === 'string')) throw new Error('请选择有效的搜索书源');
            const job = searches.start(requiredString(args.query), args.sourceIds as string[]);
            singleSearch?.abort();
            result = job;
            break;
          }
          case 'online.searchAll.status': result = searches.status(requiredString(args.id)); break;
          case 'online.searchAll.cancel': result = searches.cancel(requiredString(args.id)); break;
          case 'online.add': {
            if (!isRecord(args.result)) throw new Error('书籍信息无效');
            result = await online.add(args.result as unknown as OnlineSearchResult);
            break;
          }
          case 'online.open': {
            const book = await online.open(requiredString(args.id), args.refresh === true);
            result = sync ? await sync.online(book) : book;
            break;
          }
          case 'online.chapter': result = await online.chapter(requiredString(args.id), args.chapter as number, args.refresh === true); break;
          case 'online.progress': {
            const position = await online.saveProgress(requiredString(args.id), args.chapter as number, args.scroll as number);
            await sync?.saveOnline(position);
            break;
          }
          case 'online.pin': result = await online.pinBook(requiredString(args.id), args.pinned === true); break;
          case 'online.switchSource': {
            if (!isRecord(args.result)) throw new Error('目标书源信息无效');
            result = await online.switchSource(requiredString(args.id), args.result as unknown as OnlineSearchResult);
            break;
          }
          case 'online.checkUpdates': {
            const ids = Array.isArray(args.ids) && args.ids.every(item => typeof item === 'string') ? args.ids as string[] : undefined;
            result = await online.checkAllUpdates(ids);
            break;
          }
          case 'online.exportTxt': {
            const built = await online.buildCachedTxt(requiredString(args.id));
            const safeName = built.title.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 100) || 'vsread-book';
            const destination = await platform.selectExportFile(safeName + '.txt');
            if (!destination) {
              result = { exported: false, exportedChapters: 0, totalChapters: built.totalChapters };
              break;
            }
            const tempPath = `${destination}.vsread-tmp`;
            await writeFile(tempPath, built.content, 'utf8');
            await rename(tempPath, destination);
            result = { exported: true, filePath: destination, exportedChapters: built.exportedChapters, totalChapters: built.totalChapters };
            break;
          }
          case 'online.cache': result = await online.cacheChapters(requiredString(args.id), args.from as number, args.count as number); break;
          case 'online.cacheAll.start': result = await online.startCacheAll(requiredString(args.id)); break;
          case 'online.cacheAll.status': result = online.cacheAllStatus(requiredString(args.id)); break;
          case 'online.cacheAll.cancel': result = online.cancelCacheAll(requiredString(args.id)); break;
          case 'online.clearCache': result = await online.clearCache(requiredString(args.id)); break;
          case 'online.remove': result = await online.removeBook(requiredString(args.id)); break;
          case 'replaceRules.list': result = online.listReplaceRules(); break;
          case 'replaceRules.save': result = await online.saveReplaceRule(args.rule); break;
          case 'replaceRules.toggle': result = await online.toggleReplaceRule(requiredString(args.id), args.enabled === true); break;
          case 'replaceRules.remove': result = await online.removeReplaceRule(requiredString(args.id)); break;
          case 'updates.check': result = await updates.check(); break;
          case 'updates.install': {
            if (!updates.install) throw new Error('请从发布页下载桌面更新包');
            result = await updates.install();
            break;
          }
          case 'updates.reload': {
            if (!updates.reload) throw new Error('此环境无法通过阅读器重载');
            await Promise.all([libraryStore.flush(), online.flush(), log.flush()]);
            await updates.reload();
            break;
          }
          case 'updates.open': await updates.open(); break;
          case 'updates.auth': {
            if (!updates.auth || (args.action !== 'set' && args.action !== 'clear')) throw new Error('令牌操作无效');
            await updates.auth(args.action);
            break;
          }
          default: throw new Error('不支持的阅读器请求');
        }
        if (traced) log.write('info', 'rpc.complete', { method: request.method, requestId: request.id, elapsedMs: Date.now() - started });
        return { id: request.id, result };
      } catch (error) {
        log.write('error', 'rpc.failed', { method: request.method, requestId: request.id, elapsedMs: Date.now() - started, ...diagnosticError(error) });
        return { id: request.id, error: errorMessage(error) };
      }
    },
  };
}

export function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function requiredString(value: unknown): string { if (typeof value !== 'string' || !value.trim()) throw new Error('请求参数无效'); return value; }
function optionalString(value: unknown): string | undefined { if (value === undefined) return undefined; return requiredString(value); }
