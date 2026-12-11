import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { _electron } from 'playwright';
import { expect } from '@playwright/test';
import { createFixtures } from './fixtures.mjs';
import onlineModule from '../src/extension/online/library.ts';

const { OnlineLibrary } = onlineModule;

const testDirectory = path.resolve('.test-data');
await mkdir(testDirectory, { recursive: true });
const profile = await mkdtemp(path.join(testDirectory, 'desktop-'));
const fixtures = await createFixtures(path.join(profile, 'fixtures'));
const executablePath = process.env.VSREAD_DESKTOP_EXECUTABLE;
const launch = () => _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : [path.resolve('dist/desktop')]), `--user-data-dir=${profile}`],
});

// 通过既有书库 API 准备离线缓存，使应用进程使用真实落盘数据，测试可脱离书源站点执行。
async function seedOnlineBook() {
  const address = 'https://desktop.example';
  const online = new OnlineLibrary(path.join(profile, 'online'), {
    fetchText: async url => ({ url, text: url.endsWith('/book')
      ? '<a class="chapter" href="/first">第一章 灯塔</a>'
      : '<article id="content">灯塔的故事已经缓存。</article>' }),
  });
  await online.load();
  const imported = await online.importSources({ json: JSON.stringify({
    bookSourceName: '桌面测试书源', bookSourceUrl: address, searchUrl: '/search?q={{key}}',
    ruleSearch: { bookList: '.book', name: '.name@text', bookUrl: 'a@href' }, ruleBookInfo: {},
    ruleToc: { chapterList: 'a.chapter', chapterName: '@text', chapterUrl: '@href' },
    ruleContent: { content: '#content@html' },
  }) });
  const book = await online.add({ sourceId: imported.sources[0].id, title: '离线灯塔', url: `${address}/book` });
  await online.chapter(book.id, 0);
  await online.flush();
}

let desktop;
try {
  await seedOnlineBook();
  desktop = await launch();
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), profile);
  const page = await desktop.firstWindow();
  page.on('pageerror', error => console.error(error.message));
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.getByRole('button', { name: '打开文件', exact: true })).toBeEnabled();
  await expect(page.getByRole('region', { name: '空白文档' })).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('button', { name: '我的书架', exact: true })).toBeHidden();
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), '文档预览');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  const tab = name => page.getByRole('button', { name, exact: true }).click();

  const open = async file => {
    await desktop.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, path.join(fixtures, file));
    await page.getByRole('button', { name: '打开文件', exact: true }).click();
  };

  await open('demo.epub');
  const epub = page.frameLocator('.epub-surface iframe');
  await expect(epub.getByRole('heading', { name: '第一章 星海' })).toBeVisible();
  await expect.poll(() => epub.getByRole('img', { name: '星海插图' }).evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(epub.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await tab('视图');
  await page.getByLabel('文档外观').selectOption('ide');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(epub.locator('body')).toHaveCSS('background-color', 'rgb(40, 46, 56)');
  await page.getByLabel('文档外观').selectOption('light');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await page.evaluate(() => window.__epubScriptRan), undefined);
  console.log('通过 EPUB 正文、离线插图和隔离检查');

  await open('demo.pdf');
  await expect(page.locator('.pdf-page canvas')).toBeVisible();
  await expect(page.locator('.pdf-page .textLayer')).toContainText('VSRead - Page 1');
  await page.getByRole('button', { name: '放大页面' }).click();
  await expect(page.getByLabel('当前页面比例')).toHaveText('110%');
  console.log('通过 PDF Worker、画布和可搜索文本层');

  await tab('文件');
  await tab('我的书架');
  await page.getByRole('button', { name: '阅读 离线灯塔', exact: true }).click();
  await expect(page.getByTestId('online-reading-surface')).toContainText('灯塔的故事已经缓存。');
  await expect(page.getByRole('heading', { name: '离线灯塔' })).toBeHidden();
  await expect(page.getByRole('button', { name: '导出 TXT', exact: true })).toBeHidden();
  await tab('导航');
  const exported = path.join(profile, 'exported.txt');
  await desktop.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, exported);
  await page.getByRole('button', { name: '导出 TXT', exact: true }).click();
  await expect.poll(() => readFile(exported, 'utf8').catch(() => '')).toContain('灯塔的故事已经缓存。');
  console.log('通过统一书架、在线离线缓存及 TXT 导出');

  await open('demo.txt');
  const paper = page.locator('.txt-content');
  await expect(paper).toContainText('第一章 星海');
  await expect(paper).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('complementary', { name: '章节目录' })).toBeHidden();
  await expect(page.locator('.desktop-header')).not.toContainText('demo');
  await page.getByRole('button', { name: '增大字号' }).click();
  await expect(paper).toHaveCSS('font-size', '20px');
  await page.getByRole('button', { name: '阅读设置' }).click();
  await expect(page.getByLabel('阅读主题').locator('option:checked')).toHaveText('纸间 · 浅色');
  await page.getByLabel('字号数值').fill('22');
  await page.keyboard.press('Escape');
  await expect(paper).toHaveCSS('font-size', '22px');
  await tab('视图');
  await tab('专注阅读');
  await expect(page.getByRole('button', { name: '打开文件', exact: true })).toBeHidden();
  await page.keyboard.press('Escape');
  await tab('排版');
  await page.screenshot({ path: path.join(testDirectory, 'desktop-preview.png') });
  await page.getByRole('button', { name: '下一页' }).click();
  await expect.poll(() => page.locator('.txt-surface').evaluate(surface => surface.scrollTop)).toBeGreaterThan(0);
  await tab('导航');
  await tab('切换目录');
  await tab('第二章 远航');
  await expect(paper).toContainText('第二章 远航');
  await desktop.close();
  desktop = undefined;

  desktop = await launch();
  const reopened = await desktop.firstWindow();
  await expect(reopened.locator('.txt-content')).toContainText('第二章 远航');
  await expect(reopened.locator('.txt-content')).toHaveCSS('font-size', '22px');
  await expect(reopened.getByRole('complementary', { name: '章节目录' })).toBeHidden();
  await reopened.getByRole('button', { name: '文件', exact: true }).click();
  await reopened.getByRole('button', { name: '空白文档', exact: true }).click();
  await expect(reopened.getByRole('region', { name: '空白文档' })).toBeVisible();
  console.log('通过 TXT、白纸工作区、功能区、目录与重启续读');
} finally {
  await desktop?.close();
  if (path.dirname(profile) === testDirectory) await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
