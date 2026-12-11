import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ShelfSyncResult } from '../shared/model';
import { diagnosticError, type DiagnosticSink } from './diagnostics';
import type { BookLibrary } from './library';
import { OnlineLibrary } from './online/library';
import type { ReadingProgressSync } from './progressSync';
import { LibraryStore } from './store';

export function emptyShelfSync(): ShelfSyncResult {
  return { found: false, local: 0, online: 0, cached: 0, failures: 0 };
}

export function desktopShelfRoot(): string {
  return path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'VSRead Desktop');
}

/** 源端只读取已落盘的书架快照，目标端通过原有导入和缓存队列写入副本。 */
export async function importShelfFrom(sourceRoot: string, library: BookLibrary, online: OnlineLibrary, sync: ReadingProgressSync | undefined, log: DiagnosticSink): Promise<ShelfSyncResult> {
  const report = emptyShelfSync();
  try {
    if (!(await stat(sourceRoot)).isDirectory()) throw new Error('来源书架位置不是目录');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return report;
    throw error;
  }
  report.found = true;

  const originals = new LibraryStore(sourceRoot);
  try {
    await originals.load({ readOnly: true });
    const existing = new Set(library.store.data.books.map(book => book.id));
    for (const book of originals.data.books) {
      try {
        if (existing.has(book.id)) { await sync?.local(book); continue; }
        // 内容必须和源索引的哈希一致，TXT 在目标端沿用源编码重新生成分块。
        await library.importFile(path.join(sourceRoot, 'books', book.id, `book.${book.format}`), book);
        existing.add(book.id);
        report.local++;
      } catch (error) { report.failures++; log('warn', 'shelf.local_book_import_failed', diagnosticError(error)); }
    }
  } catch (error) { report.failures++; log('warn', 'shelf.local_library_read_failed', diagnosticError(error)); }

  const originalOnline = new OnlineLibrary(path.join(sourceRoot, 'online'));
  try {
    await originalOnline.load({ readOnly: true });
    if (sync) for (const book of originalOnline.listBooks()) await sync.online(book);
    const merged = await online.importShelf(originalOnline);
    report.online = merged.online;
    report.cached = merged.cached;
    report.failures += merged.failures;
  } catch (error) { report.failures++; log('warn', 'shelf.online_import_failed', diagnosticError(error)); }
  return report;
}
