import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DiagnosticLog } from '../src/extension/diagnostics';
import { BookLibrary } from '../src/extension/library';
import { OnlineLibrary } from '../src/extension/online/library';
import { ReadingProgressSync } from '../src/extension/progressSync';
import { createReaderSession } from '../src/extension/readerHost';
import { LibraryStore } from '../src/extension/store';
import type { OpenBook, Progress, RpcResponse } from '../src/shared/model';
import type { OnlineBookRecord } from '../src/shared/online';

const source = {
  bookSourceName: '同步测试', bookSourceUrl: 'https://reader.example', searchUrl: '/search?q={{key}}',
  ruleSearch: { bookList: '.book', name: '.name@text', bookUrl: 'a@href' }, ruleBookInfo: {},
  ruleToc: { chapterList: 'a.chapter', chapterName: '@text', chapterUrl: '@href' },
  ruleContent: { content: '#content@text' },
};

async function createHost(root: string, name: string, catalog: string[] = ['a', 'b']) {
  const directory = path.join(root, name);
  const store = new LibraryStore(directory);
  const log = new DiagnosticLog(path.join(directory, 'logs'));
  const library = new BookLibrary(store, path.resolve('dist/txtWorker.cjs'));
  const online = new OnlineLibrary(path.join(directory, 'online'), {
    fetchText: async url => ({ url, text: catalog.map(id => `<a class="chapter" href="/chapters/${id}">第${id}章</a>`).join('') }),
  });
  await Promise.all([store.load(), online.load()]);
  const sync = new ReadingProgressSync(path.join(root, 'shared'));
  const session = createReaderSession({
    libraryStore: store, library, online, log, sync,
    platform: {
      initialView: () => ({}), setFocus() {}, async openLogs() {}, async importBooks() { return undefined; },
      async confirmRemove() { return false; }, async selectExportFile() { return undefined; },
      updates: { async check() { return { state: 'current', currentVersion: 'test', message: 'test' }; }, async open() {} },
    },
  });
  const receive = async <T>(method: string, args?: unknown): Promise<T> => {
    const reply = await session.receive({ id: 'test', method, args }) as RpcResponse;
    assert.equal(reply.error, undefined);
    return reply.result as T;
  };
  return { library, online, receive, sync };
}

test('两端宿主续读同一个本地文件，按最新记录恢复且允许向前翻回', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vsread-progress-sync-'));
  try {
    const file = path.join(root, 'test.txt');
    await writeFile(file, '第一章 启程\n' + '海上微光。\n'.repeat(60), 'utf8');
    const desktop = await createHost(root, 'desktop');
    const ide = await createHost(root, 'ide');
    const fromDesktop = await desktop.library.importFile(file);
    const fromIde = await ide.library.importFile(file);
    assert.equal(fromDesktop.id, fromIde.id);

    fromDesktop.progress = { position: { format: 'txt', offset: 120 }, percentage: 0.4, updatedAt: new Date(Date.now() - 5000).toISOString() };
    await desktop.receive('init');
    const opened = await ide.receive<OpenBook>('open', { id: fromIde.id });
    assert.deepEqual(opened.book.progress, fromDesktop.progress);

    await ide.receive('progress', { id: fromIde.id, progress: { position: { format: 'txt', offset: 15 }, percentage: 0.05 } });
    const latest = await desktop.receive<OpenBook>('open', { id: fromDesktop.id });
    assert.deepEqual(latest.book.progress?.position, { format: 'txt', offset: 15 });
    assert.equal(await desktop.sync.local({ ...fromDesktop, encoding: 'gb18030', progress: undefined }), undefined);
    const reset = await ide.receive<OpenBook>('encoding', { id: fromIde.id, encoding: 'utf-8' });
    assert.equal(reset.book.progress, undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('在线进度以同源章节标识恢复，目录顺序变化仍跳到同章', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vsread-progress-online-'));
  try {
    const desktop = await createHost(root, 'desktop', ['a', 'b']);
    const ide = await createHost(root, 'ide', ['b', 'a']);
    const add = async (host: typeof desktop) => {
      const imported = await host.online.importSources({ json: JSON.stringify(source) });
      return host.online.add({ sourceId: imported.sources[0].id, title: '测试书', url: 'https://reader.example/book' });
    };
    const first = await add(desktop);
    const second = await add(ide);
    await desktop.receive('online.progress', { id: first.id, chapter: 0, scroll: 0.35 });
    const resumed = await ide.receive<OnlineBookRecord>('online.open', { id: second.id });
    assert.equal(resumed.progress?.chapter, 1);
    assert.equal(resumed.progress?.scroll, 0.35);
    assert.equal((await ide.sync.online({ ...second, url: 'https://reader.example/another-book' })).progress, undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('多个进程交错写入时旧位置不覆盖更新的 PDF 位置', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vsread-progress-race-'));
  try {
    const a = new ReadingProgressSync(root);
    const b = new ReadingProgressSync(root);
    const book = { id: 'f'.repeat(64), format: 'pdf' as const, title: '测试', importedAt: '', size: 100 };
    const position = (page: number, offset: number): Progress => ({ position: { format: 'pdf', page, scroll: .5 }, percentage: .25, updatedAt: new Date(Date.now() - offset).toISOString() });
    const newest = position(2, 1000);
    await Promise.all([a.local({ ...book, progress: newest }), b.local({ ...book, progress: position(4, 3000) })]);
    assert.deepEqual(await b.local(book), newest);
  } finally { await rm(root, { recursive: true, force: true }); }
});
