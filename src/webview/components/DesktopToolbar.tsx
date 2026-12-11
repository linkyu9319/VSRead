import type { ReactNode, RefObject } from 'react';
import type { BookFormat, ReaderSettings } from '../../shared/model';
import { Icon } from './Icon';

const tabs = [
  { id: 'file', label: '文件' },
  { id: 'format', label: '排版' },
  { id: 'navigation', label: '导航' },
  { id: 'view', label: '视图' },
] as const;
export type DesktopRibbonTab = (typeof tabs)[number]['id'];

const paperPresets = {
  white: { theme: 'light' },
  ivory: { theme: 'custom', backgroundColor: '#f4ecd8', textColor: '#483d2e' },
  green: { theme: 'custom', backgroundColor: '#dcebdc', textColor: '#293a32' },
  dark: { theme: 'dark' },
} as const;
const paperSwatches = [
  { id: 'white', title: '白纸', color: '#fff' },
  { id: 'ivory', title: '米色', color: '#f4ecd8' },
  { id: 'green', title: '护眼绿', color: '#dcebdc' },
  { id: 'dark', title: '深色', color: '#242925' },
] as const;
const typePresets = [
  { label: '正文', settings: { fontFamily: 'serif', fontSize: 19, lineHeight: 1.9, paragraphSpacing: 0.8, maxWidth: 830 } },
  { label: '紧凑', settings: { fontFamily: 'sans-serif', fontSize: 17, lineHeight: 1.5, paragraphSpacing: 0.4, maxWidth: 900 } },
  { label: '舒展', settings: { fontFamily: 'serif', fontSize: 22, lineHeight: 2.1, paragraphSpacing: 1.1, maxWidth: 760 } },
] as const;

function paperChoice(settings: ReaderSettings) {
  if (settings.theme === 'light') return 'white';
  if (settings.theme !== 'custom') return settings.theme;
  const matches = (preset: { backgroundColor: string; textColor: string }) => settings.backgroundColor === preset.backgroundColor && settings.textColor === preset.textColor;
  if (matches(paperPresets.ivory)) return 'ivory';
  if (matches(paperPresets.green)) return 'green';
  return 'custom';
}

function RibbonGroup({ label, children, rows = false, gallery = false }: { label: string; children: ReactNode; rows?: boolean; gallery?: boolean }) {
  return <div className={`ribbon-group${rows ? ' ribbon-group-stacked' : ''}${gallery ? ' ribbon-group-gallery' : ''}`} role="group" aria-label={label}>
    <div className="ribbon-controls">{children}</div><span aria-hidden="true">{label}</span>
  </div>;
}

function ReadOnlyTool({ label, children, large = false }: { label: string; children: ReactNode; large?: boolean }) {
  return <button type="button" className={large ? 'document-tool document-tool-large' : 'document-tool'}
    aria-label={label} title={`${label}（只读文档）`} disabled>
    {children}{large && <span>{label}</span>}
  </button>;
}

export function DesktopToolbar(props: {
  tab: DesktopRibbonTab; format?: BookFormat; settings: ReaderSettings; busy: boolean;
  settingsVisible: boolean; updatesVisible: boolean; settingsToggle: RefObject<HTMLButtonElement | null>;
  onTab(tab: DesktopRibbonTab): void; onChange(settings: ReaderSettings): void;
  onShelf(): void; onOnline(): void; onImport(): void; onBlank(): void; onSettings(): void; onUpdates(): void; onFocus(): void; onLogs(): void;
}) {
  const { settings } = props;
  const update = (patch: Partial<ReaderSettings>) => props.onChange({ ...settings, ...patch });
  const pdf = props.format === 'pdf';
  const paper = paperChoice(settings);
  const changeSize = (step: -1 | 1) => {
    if (pdf) update({ zoom: Math.max(0.5, Math.min(3, Math.round((settings.zoom + step * 0.1) * 10) / 10)) });
    else update({ fontSize: Math.max(12, Math.min(40, settings.fontSize + step)) });
  };
  const sizeStepper = <div className="ribbon-stepper">
    <button title={pdf ? '缩小页面' : '减小字号'} aria-label={pdf ? '缩小页面' : '减小字号'} onClick={() => changeSize(-1)}>−</button>
    <output aria-label={pdf ? '当前页面比例' : '当前字号'}>{pdf ? `${Math.round(settings.zoom * 100)}%` : `${settings.fontSize} px`}</output>
    <button title={pdf ? '放大页面' : '增大字号'} aria-label={pdf ? '放大页面' : '增大字号'} onClick={() => changeSize(1)}>+</button>
  </div>;

  return <header className="app-header desktop-header">
    <div className="desktop-titlebar">
      <div className="desktop-quick-access" aria-label="快速工具栏" role="group">
        <button className="icon-button desktop-open" aria-label="打开文件" title="打开文件" disabled={props.busy} onClick={props.onImport}><Icon name="folder" size={16} /></button>
        <button className="icon-button" aria-label="新建空白预览" title="新建空白预览" onClick={props.onBlank}><Icon name="file" size={16} /></button>
        <ReadOnlyTool label="保存"><Icon name="save" size={16} /></ReadOnlyTool>
        <ReadOnlyTool label="打印"><Icon name="print" size={16} /></ReadOnlyTool>
        <button className="icon-button" aria-label="隐藏工具栏" title="隐藏工具栏" onClick={props.onFocus}><Icon name="focus" size={15} /></button>
      </div>
      <nav className="desktop-tabs" aria-label="功能区选项卡">
        {tabs.map(tab => <button key={tab.id} data-ribbon-tab={tab.id} aria-pressed={props.tab === tab.id} onClick={() => props.onTab(tab.id)}>{tab.label}</button>)}
      </nav>
      <span className="desktop-window-label">文档预览</span>
    </div>
    <div className="desktop-ribbon" aria-label="功能区">
      {props.tab === 'file' && <>
        <RibbonGroup label="打开">
          <button className="ribbon-action" onClick={props.onBlank}><Icon name="file" size={20} />空白文档</button>
          <button className="ribbon-action" onClick={props.onShelf}><Icon name="shelf" size={20} />我的书架</button>
          <button className="ribbon-action" onClick={props.onOnline}><Icon name="globe" size={20} />在线书源</button>
        </RibbonGroup>
        <RibbonGroup label="应用">
          <button data-update-toggle className="ribbon-action" aria-expanded={props.updatesVisible} onClick={props.onUpdates}><Icon name="update" size={20} />检查更新</button>
          <button className="ribbon-action" onClick={props.onLogs}><Icon name="file" size={20} />诊断日志</button>
        </RibbonGroup>
      </>}
      {props.tab === 'format' && <>
        <RibbonGroup label="剪贴板">
          <ReadOnlyTool label="粘贴" large><Icon name="paste" size={21} /></ReadOnlyTool>
          <div className="document-tool-column">
            <ReadOnlyTool label="剪切"><Icon name="cut" size={15} /></ReadOnlyTool>
            <ReadOnlyTool label="复制"><Icon name="copy" size={15} /></ReadOnlyTool>
          </div>
        </RibbonGroup>
        <RibbonGroup label={pdf ? '页面比例' : '字体'} rows>
          <div className="ribbon-row">
            {!pdf && <select aria-label="文档字体" value={settings.fontFamily} onChange={event => update({ fontFamily: event.target.value as ReaderSettings['fontFamily'] })}>
              <option value="serif">宋体</option><option value="sans-serif">系统无衬线</option>
            </select>}
            {sizeStepper}
          </div>
          <div className="ribbon-row">
            {!pdf && <div className="document-tools">
              <ReadOnlyTool label="加粗"><b>B</b></ReadOnlyTool>
              <ReadOnlyTool label="斜体"><i>I</i></ReadOnlyTool>
              <ReadOnlyTool label="下划线"><u>U</u></ReadOnlyTool>
            </div>}
            <div className="ribbon-row ribbon-segment" role="group" aria-label={pdf ? '缩放预设' : '字号预设'}>
              {pdf ? [0.75, 1, 1.25].map(zoom => <button key={zoom} type="button" title={`缩放到 ${Math.round(zoom * 100)}%`} aria-pressed={settings.zoom === zoom} onClick={() => update({ zoom })}>{Math.round(zoom * 100)}%</button>)
                : [16, 19, 24].map(fontSize => <button key={fontSize} type="button" title={`字号 ${fontSize} 像素`} aria-pressed={settings.fontSize === fontSize} onClick={() => update({ fontSize })}>{fontSize}</button>)}
            </div>
          </div>
        </RibbonGroup>
        {!pdf && <RibbonGroup label="对齐" rows>
          <div className="document-tools">
            <ReadOnlyTool label="项目符号"><Icon name="bullets" size={15} /></ReadOnlyTool>
            <ReadOnlyTool label="编号"><Icon name="numbering" size={15} /></ReadOnlyTool>
          </div>
          <div className="document-tools">
            <ReadOnlyTool label="左对齐"><Icon name="alignLeft" size={15} /></ReadOnlyTool>
            <ReadOnlyTool label="居中"><Icon name="alignCenter" size={15} /></ReadOnlyTool>
            <ReadOnlyTool label="右对齐"><Icon name="alignRight" size={15} /></ReadOnlyTool>
            <ReadOnlyTool label="两端对齐"><Icon name="justify" size={15} /></ReadOnlyTool>
          </div>
        </RibbonGroup>}
        <RibbonGroup label={pdf ? '显示' : '段落'} rows>
          {pdf ? <label className="ribbon-setting"><Icon name="contrast" size={14} /> 滤镜<select value={settings.pdfFilter} onChange={event => update({ pdfFilter: event.target.value as ReaderSettings['pdfFilter'] })}>
            <option value="none">原稿</option><option value="sepia">暖纸</option><option value="dark">反色</option>
          </select></label> : <>
            <label className="ribbon-setting"><Icon name="lineHeight" size={14} />行距<input type="range" min="1.2" max="3" step="0.1" value={settings.lineHeight} onChange={event => update({ lineHeight: Number(event.target.value) })} /><output>{settings.lineHeight.toFixed(1)}</output></label>
            <label className="ribbon-setting"><Icon name="paragraphGap" size={14} />段距<input type="range" min="0" max="2.4" step="0.2" value={settings.paragraphSpacing} onChange={event => update({ paragraphSpacing: Number(event.target.value) })} /><output>{settings.paragraphSpacing.toFixed(1)}</output></label>
          </>}
        </RibbonGroup>
        {!pdf && <RibbonGroup label="纸张" rows>
          <div className="ribbon-row"><label>纸面<select value={paper} onChange={event => {
            const preset = paperPresets[event.target.value as keyof typeof paperPresets];
            if (preset) update(preset);
          }}>
            <option value="white">白纸</option><option value="ivory">米色</option><option value="green">护眼绿</option><option value="dark">深色</option>
            {settings.theme === 'ide' && <option value="ide">跟随系统</option>}
            {paper === 'custom' && <option value="custom">自定义</option>}
          </select></label><div className="ribbon-swatches" role="group" aria-label="快速配色">
            {paperSwatches.map(swatch => <button type="button" key={swatch.id} title={swatch.title} aria-label={`切换为${swatch.title}`} aria-pressed={paper === swatch.id} onClick={() => update(paperPresets[swatch.id])}><span style={{ backgroundColor: swatch.color }} /></button>)}
          </div></div>
          <label className="ribbon-setting"><Icon name="margin" size={14} />正文宽度<input type="range" min="480" max="1400" step="20" value={settings.maxWidth} onChange={event => update({ maxWidth: Number(event.target.value) })} /><output>{settings.maxWidth}</output></label>
        </RibbonGroup>}
        {!pdf && <RibbonGroup label="样式" gallery>
          {typePresets.map(preset => <button className="ribbon-preset" key={preset.label} type="button" aria-label={preset.label} title={`应用${preset.label}版式`}
            aria-pressed={Object.entries(preset.settings).every(([key, value]) => settings[key as keyof ReaderSettings] === value)} onClick={() => update(preset.settings)}>
            <span className={`ribbon-preset-sample ribbon-sample-${preset.settings.fontFamily}`} style={{ fontSize: preset.settings.fontSize }}>{preset.label}</span>
            <span className="ribbon-preset-type" aria-hidden="true">{preset.settings.fontSize} px</span>
          </button>)}
        </RibbonGroup>}
        {props.format === 'epub' && <RibbonGroup label="阅读方式">
          <label className="ribbon-setting"><Icon name="pages" size={15} /><select aria-label="EPUB 阅读方式" value={settings.flow} onChange={event => update({ flow: event.target.value as ReaderSettings['flow'] })}>
            <option value="scrolled">连续滚动</option><option value="paginated">分页阅读</option>
          </select></label>
        </RibbonGroup>}
        <RibbonGroup label="偏好">
          <button ref={props.settingsToggle} data-settings-toggle className="ribbon-action" aria-expanded={props.settingsVisible} aria-controls="reading-settings" onClick={props.onSettings}><Icon name="settings" size={20} />阅读设置</button>
        </RibbonGroup>
      </>}
      {props.tab === 'view' && <>
        <RibbonGroup label="外观">
          <select aria-label="文档外观" value={settings.theme} onChange={event => update({ theme: event.target.value as ReaderSettings['theme'] })}>
            <option value="ide">跟随系统</option><option value="light">浅色纸面</option><option value="dark">深色纸面</option><option value="custom">自定义</option>
          </select>
        </RibbonGroup>
        <RibbonGroup label="窗口">
          <button className="ribbon-action" title="专注阅读 · Ctrl+Alt+H" onClick={props.onFocus}><Icon name="focus" size={20} />专注阅读</button>
        </RibbonGroup>
      </>}
    </div>
    <div className="desktop-ruler" aria-hidden="true"><span /></div>
  </header>;
}
