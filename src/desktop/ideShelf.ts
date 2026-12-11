import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ShelfSyncResult } from '../shared/model';
import type { BookLibrary } from '../extension/library';
import type { OnlineLibrary } from '../extension/online/library';
import type { ReadingProgressSync } from '../extension/progressSync';
import { diagnosticError, type DiagnosticSink } from '../extension/diagnostics';
import { emptyShelfSync, importShelfFrom } from '../extension/shelfSync';

const ideNames = ['CodeBuddy CN', 'CodeBuddy', 'Code', 'Code - Insiders'];
const extension = 'vsread-local.vsread';

export async function syncIdeShelf(appData: string, library: BookLibrary, online: OnlineLibrary, sync: ReadingProgressSync | undefined, log: DiagnosticSink): Promise<ShelfSyncResult> {
  const report = emptyShelfSync();
  for (const name of ideNames) {
    const user = path.join(appData, name, 'User');
    const profiles = path.join(user, 'profiles');
    const profileDirs = await readdir(profiles, { withFileTypes: true }).catch(() => []);
    const directories = [user, ...profileDirs.filter(entry => entry.isDirectory()).map(entry => path.join(profiles, entry.name))];
    for (const directory of directories) {
      const root = path.join(directory, 'globalStorage', extension);
      try {
        const imported = await importShelfFrom(root, library, online, sync, log);
        report.found ||= imported.found;
        report.local += imported.local;
        report.online += imported.online;
        report.cached += imported.cached;
        report.failures += imported.failures;
      } catch (error) { report.failures++; log('warn', 'shelf.ide_root_read_failed', diagnosticError(error)); }
    }
  }
  return report;
}
