import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { IdeShelfSyncResult } from '../shared/model';
import type { BookLibrary } from '../extension/library';
import { LibraryStore } from '../extension/store';
import { OnlineLibrary } from '../extension/online/library';
import type { ReadingProgressSync } from '../extension/progressSync';
import { diagnosticError, type DiagnosticSink } from '../extension/diagnostics';

const ideNames = ['CodeBuddy CN', 'CodeBuddy', 'Code', 'Code - Insiders'];
const extension = 'vsread-local.vsread';

export function emptyIdeShelfSync(): IdeShelfSyncResult {
  return { found: false, local: 0, online: 0, cached: 0, failures: 0 };
}

export async function syncIdeShelf(appData: string, library: BookLibrary, online: OnlineLibrary, sync: ReadingProgressSync | undefined, log: DiagnosticSink): Promise<IdeShelfSyncResult> {
  const report = emptyIdeShelfSync();
  for (const name of ideNames) {
    const user = path.join(appData, name, 'User');
    const profiles = path.join(user, 'profiles');
    const profileDirs = await readdir(profiles, { withFileTypes: true }).catch(() => []);
    const directories = [user, ...profileDirs.filter(entry => entry.isDirectory()).map(entry => path.join(profiles, entry.name))];
    for (const directory of directories) {
      const root = path.join(directory, 'globalStorage', extension);
      try { await access(root); } catch { continue; }
      report.found = true;
      const originals = new LibraryStore(root);
      const originalOnline = new OnlineLibrary(path.join(root, 'online'));
      try {
        await originals.load({ readOnly: true });
        const existing = new Set(library.store.data.books.map(book => book.id));
        for (const book of originals.data.books) {
          if (existing.has(book.id)) { await sync?.local(book); continue; }
          try {
            // 只读取 IDE 已导入的内容副本，并由导入器校验文件哈希。
            const file = path.join(root, 'books', book.id, `book.${book.format}`);
            await library.importFile(file, book);
            existing.add(book.id);
            report.local++;
          } catch (error) { report.failures++; log('warn', 'shelf.ide_book_import_failed', diagnosticError(error)); }
        }
      } catch (error) { report.failures++; log('warn', 'shelf.ide_library_read_failed', diagnosticError(error)); }
      try {
        await originalOnline.load({ readOnly: true });
        if (sync) for (const book of originalOnline.listBooks()) await sync.online(book);
        const merged = await online.importShelf(originalOnline);
        report.online += merged.online;
        report.cached += merged.cached;
        report.failures += merged.failures;
      } catch (error) { report.failures++; log('warn', 'shelf.ide_online_import_failed', diagnosticError(error)); }
    }
  }
  return report;
}
