import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { BookRecord, Progress } from '../shared/model';
import type { OnlineBookRecord, OnlineProgressLocation } from '../shared/online';
import { boundedNumber, isRecord, validateProgress } from '../shared/validation';
import type { DiagnosticSink } from './diagnostics';

const REVISION = /^\d{13}-[a-f0-9-]{36}\.json$/;
const HISTORY_SIZE = 6;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const onlineKey = (book: Pick<OnlineBookRecord, 'sourceId' | 'url'>) => hash(`${book.sourceId}\n${book.url}`);

function recordedTime(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return time >= 1_000_000_000_000 && time <= Date.now() + 30_000 ? time : 0;
}

/** 两端各自保存书库，仅在同一 Windows 用户目录交换阅读位置。 */
export class ReadingProgressSync {
  private warned = false;

  constructor(private root: string, private log?: DiagnosticSink) {}

  async local(book: BookRecord): Promise<Progress | undefined> {
    const key = hash(`${book.id}\n${book.format}\n${book.format === 'txt' ? book.encoding ?? '' : ''}`);
    return (await this.exchange('local', key, book.progress, raw => {
      if (!isRecord(raw) || typeof raw.updatedAt !== 'string') return undefined;
      return { ...validateProgress(raw, book.format), updatedAt: raw.updatedAt };
    })) ?? book.progress;
  }

  async online(book: OnlineBookRecord): Promise<OnlineBookRecord> {
    const { progress } = book;
    const chapter = progress && book.chapters[progress.chapter];
    const current = progress && chapter ? { chapterId: chapter.id, scroll: progress.scroll, updatedAt: progress.updatedAt } : undefined;
    const latest = await this.exchange('online', onlineKey(book), current, raw => {
      const record = this.decodeOnline(raw);
      return record && book.chapters.some(chapter => chapter.id === record.chapterId) ? record : undefined;
    });
    if (!latest) return book;
    return { ...book, progress: { chapter: book.chapters.findIndex(chapter => chapter.id === latest.chapterId), scroll: latest.scroll, updatedAt: latest.updatedAt } };
  }

  async saveOnline({ sourceId, url, ...position }: OnlineProgressLocation): Promise<void> {
    await this.exchange('online', onlineKey({ sourceId, url }), position, raw => this.decodeOnline(raw));
  }

  private decodeOnline(raw: unknown) {
    if (isRecord(raw) && typeof raw.chapterId === 'string' && /^[a-f0-9]{64}$/.test(raw.chapterId) && typeof raw.updatedAt === 'string') {
      return { chapterId: raw.chapterId, scroll: boundedNumber(raw.scroll, 0, 1, 0), updatedAt: raw.updatedAt };
    }
  }

  private async exchange<T extends { updatedAt: string }>(kind: string, key: string, local: T | undefined, decode: (value: unknown) => T | undefined): Promise<T | undefined> {
    try {
      const directory = path.join(this.root, kind, key);
      const files = await this.revisions(directory);
      const localTime = recordedTime(local?.updatedAt);
      for (const name of files) {
        const stamp = Number(name.slice(0, 13));
        if (stamp < 1_000_000_000_000 || stamp < localTime) break;
        // 同时翻页时，按不可变文件名固定顺序，坏记录可跳过继续查找。
        try {
          const file = path.join(directory, name);
          if ((await stat(file)).size > 8192) continue;
          const value = decode(JSON.parse(await readFile(file, 'utf8')));
          if (value && recordedTime(value.updatedAt) === stamp) return value;
        } catch { /* 单条记录不可读时保留其余可用位置。 */ }
      }
      if (local && localTime) {
        await mkdir(directory, { recursive: true });
        const file = path.join(directory, `${localTime}-${randomUUID()}.json`);
        const temporary = `${file}.tmp`;
        try {
          await writeFile(temporary, JSON.stringify(local), { flag: 'wx' });
          await rename(temporary, file);
        } finally { await rm(temporary, { force: true }).catch(() => undefined); }
        // 文件从不原地替换，清理较旧版本时不会删掉另一端刚写入的位置。
        const older = (await this.revisions(directory)).slice(HISTORY_SIZE);
        await Promise.all(older.map(name => rm(path.join(directory, name), { force: true }).catch(() => undefined)));
      }
    } catch (error) {
      if (!this.warned) this.log?.('warn', 'progress.sync_unavailable', { code: (error as NodeJS.ErrnoException).code });
      this.warned = true;
    }
  }

  private async revisions(directory: string): Promise<string[]> {
    try { return (await readdir(directory)).filter(name => REVISION.test(name)).sort().reverse(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  }
}

export function windowsReadingProgressSync(log: DiagnosticSink): ReadingProgressSync | undefined {
  if (process.platform !== 'win32') return undefined;
  const profile = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  return new ReadingProgressSync(path.join(profile, 'VSRead', 'reading-progress-v1'), log);
}
