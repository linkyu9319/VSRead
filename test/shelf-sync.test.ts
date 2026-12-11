import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BookLibrary } from '../src/extension/library';
import { OnlineLibrary } from '../src/extension/online/library';
import type { TextFetcher } from '../src/extension/online/network';
import { LibraryStore } from '../src/extension/store';
import { importShelfFrom } from '../src/extension/shelfSync';
import type { DiagnosticSink } from '../src/extension/diagnostics';

const source = {
  bookSourceName: '书架同步测试', bookSourceUrl: 'https://reader.example', searchUrl: '/search?q={{key}}',
  ruleSearch: { bookList: '.book', name: '.name@text', bookUrl: 'a@href' }, ruleBookInfo: {},
  ruleToc: { chapterList: 'a.chapter', chapterName: '@text', chapterUrl: '@href' },
  ruleContent: { content: '#content@text' },
};

async function createShelf(root: string, fetchText?: TextFetcher) {
  const store = new LibraryStore(root);
  const library = new BookLibrary(store, path.resolve('dist/txtWorker.cjs'));
  const online = new OnlineLibrary(path.join(root, 'online'), {
    fetchText: fetchText ?? (() => { throw new Error('同步和读取已缓存章节应离线完成'); }),
  });
  await Promise.all([store.load(), online.load()]);
  return { store, library, online };
}

const noLog: DiagnosticSink = () => {};

test('双向补入本地书与在线缓存，保留阅读位置并避免重复入架', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vsread-shelf-sync-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const desktop = await createShelf(path.join(root, 'VSRead Desktop'), async url => ({
    url, text: url.endsWith('/book')
      ? '<a class="chapter" href="/first">第一章</a><a class="chapter" href="/second">第二章</a>'
      : `<div id="content">缓存正文 ${new URL(url).pathname}</div>`,
  }));
  const ide = await createShelf(path.join(root, 'ide'));

  const filename = path.join(root, '桌面导入.txt');
  const text = '第一章 星海\n启程后看见了远处的灯。';
  await writeFile(filename, text);
  const book = await desktop.library.importFile(filename);
  book.author = '桌面端作者';
  book.progress = { position: { format: 'txt', offset: 8 }, percentage: 0.4, updatedAt: new Date().toISOString() };
  await desktop.store.save();
  await rm(filename);

  const { sources: [bookSource] } = await desktop.online.importSources({ json: JSON.stringify(source) });
  const onlineBook = await desktop.online.add({ sourceId: bookSource.id, title: '桌面在线书', url: 'https://reader.example/book' });
  await desktop.online.chapter(onlineBook.id, 0);
  await desktop.online.saveProgress(onlineBook.id, 0, 0.3);

  const syncToIde = () => importShelfFrom(desktop.store.root, ide.library, ide.online, undefined, noLog);
  assert.deepEqual(await syncToIde(), { found: true, local: 1, online: 1, cached: 1, failures: 0 });
  const localCopy = ide.library.book(book.id);
  assert.equal(localCopy.title, book.title);
  assert.equal(localCopy.author, book.author);
  assert.deepEqual(localCopy.progress, book.progress);
  assert.equal(await readFile(ide.library.source(localCopy), 'utf8'), text);

  const onlineCopy = await ide.online.open(onlineBook.id);
  assert.equal(onlineCopy.title, onlineBook.title);
  assert.equal(onlineCopy.chapters.length, 2);
  assert.equal(onlineCopy.progress?.scroll, 0.3);
  assert.equal(ide.online.listSources()[0].id, bookSource.id);
  assert.equal((await ide.online.chapter(onlineBook.id, 0)).text, '缓存正文 /first');

  await desktop.online.chapter(onlineBook.id, 1);
  assert.deepEqual(await syncToIde(), { found: true, local: 0, online: 0, cached: 1, failures: 0 });
  assert.equal((await ide.online.chapter(onlineBook.id, 1)).text, '缓存正文 /second');
  assert.deepEqual(await syncToIde(), { found: true, local: 0, online: 0, cached: 0, failures: 0 });

  const fromIde = path.join(root, '插件导入.txt');
  await writeFile(fromIde, '第一章 旅程\n群山之后有清晨。');
  const ideBook = await ide.library.importFile(fromIde);
  const reverse = await importShelfFrom(ide.store.root, desktop.library, desktop.online, undefined, noLog);
  assert.deepEqual(reverse, { found: true, local: 1, online: 0, cached: 0, failures: 0 });
  assert.deepEqual(desktop.store.data.books.map(item => item.id), [book.id, ideBook.id]);
});

test('书架同步跳过内容与索引不一致的书籍，其他书籍仍可导入', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vsread-shelf-failed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const desktop = await createShelf(path.join(root, 'VSRead Desktop'));
  const ide = await createShelf(path.join(root, 'ide'));

  const filename = path.join(root, '篡改的书籍.txt');
  await writeFile(filename, '原始正文');
  const damaged = await desktop.library.importFile(filename);
  await writeFile(desktop.library.source(damaged), '与索引不一致的副本');
  const goodFile = path.join(root, '正常书籍.txt');
  await writeFile(goodFile, '保留的正文');
  const good = await desktop.library.importFile(goodFile);

  const result = await importShelfFrom(desktop.store.root, ide.library, ide.online, undefined, noLog);
  assert.deepEqual(result, { found: true, local: 1, online: 0, cached: 0, failures: 1 });
  assert.deepEqual(ide.store.data.books.map(item => item.id), [good.id]);
});
