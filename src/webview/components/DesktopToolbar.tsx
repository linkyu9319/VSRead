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

function RibbonGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ribbon-group" role="group" aria-label={label}>
    <div className="ribbon-controls">{children}</div><span aria-hidden="true">{label}</span>
  </div>;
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
  const changeSize = (step: -1 | 1) => {
    if (pdf) update({ zoom: Math.max(0.5, Math.min(3, Math.round((settings.zoom + step * 0.1) * 10) / 10)) });
    else update({ fontSize: Math.max(12, Math.min(40, settings.fontSize + step)) });
  };

  return <header className="app-header desktop-header">
    <div className="desktop-titlebar">
      <button className="icon-button desktop-open" aria-label="打开文件" title="打开文件" disabled={props.busy} onClick={props.onImport}><Icon name="folder" size={17} /></button>
      <span>文档预览</span>
    </div>
    <nav className="desktop-tabs" aria-label="功能区选项卡">
      {tabs.map(tab => <button key={tab.id} data-ribbon-tab={tab.id} aria-pressed={props.tab === tab.id} onClick={() => props.onTab(tab.id)}>{tab.label}</button>)}
    </nav>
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
        <RibbonGroup label={pdf ? '页面比例' : '字体'}>
          {!pdf && <select aria-label="文档字体" value={settings.fontFamily} onChange={event => update({ fontFamily: event.target.value as ReaderSettings['fontFamily'] })}>
            <option value="serif">宋体</option><option value="sans-serif">系统无衬线</option>
          </select>}
          <div className="ribbon-stepper">
            <button aria-label={pdf ? '缩小页面' : '减小字号'} onClick={() => changeSize(-1)}>−</button>
            <output aria-label={pdf ? '当前页面比例' : '当前字号'}>{pdf ? `${Math.round(settings.zoom * 100)}%` : `${settings.fontSize} px`}</output>
            <button aria-label={pdf ? '放大页面' : '增大字号'} onClick={() => changeSize(1)}>+</button>
          </div>
        </RibbonGroup>
        <RibbonGroup label={pdf ? '显示' : '段落'}>
          {pdf ? <label>滤镜<select value={settings.pdfFilter} onChange={event => update({ pdfFilter: event.target.value as ReaderSettings['pdfFilter'] })}>
            <option value="none">原稿</option><option value="sepia">暖纸</option><option value="dark">反色</option>
          </select></label> : <>
            <label>行距<input type="range" min="1.2" max="3" step="0.1" value={settings.lineHeight} onChange={event => update({ lineHeight: Number(event.target.value) })} /><output>{settings.lineHeight.toFixed(1)}</output></label>
            <label>段距<input type="range" min="0" max="2.4" step="0.2" value={settings.paragraphSpacing} onChange={event => update({ paragraphSpacing: Number(event.target.value) })} /><output>{settings.paragraphSpacing.toFixed(1)}</output></label>
          </>}
        </RibbonGroup>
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
  </header>;
}
