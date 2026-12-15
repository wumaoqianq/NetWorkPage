import { useEffect, useRef, useState } from 'react';
import { Bell, CalendarCheck, Check, ClockCounterClockwise, Database, FolderSimple, GearSix, Moon, Palette, PuzzlePiece, ShareNetwork, Sparkle, Sun, Tag } from '@phosphor-icons/react';
import { THEMES } from '../useTheme.js';

const tools = [
  ['recent', '最近', '最近访问与频率', ClockCounterClockwise, true],
  ['devices', '扩展', '浏览器扩展', PuzzlePiece, false],
  ['sharing', '分享', '分享链接', ShareNetwork, false],
  ['notifications', '通知', '通知中心', Bell, false],
  ['data', '数据', '数据管理', Database, false],
];

export function WorkspaceActions({ demo = false, admin, active = '', unreadNotifications = 0, planDockOpen = false, planOverdueCount = 0, planActiveCount = 0, onTogglePlanDock, onOpenOverdueModal, extensionPresence = null, theme = 'light', onThemeChange, onSelect }) {
  const [openMenu, setOpenMenu] = useState('');
  const root = useRef(null);
  const trigger = useRef(null);
  const extConnected = !demo && extensionPresence?.status === 'installed';
  const extVersion = extensionPresence?.version || '';
  useEffect(() => {
    if (!openMenu) return undefined;
    const outside = event => { if (!root.current?.contains(event.target)) setOpenMenu(''); };
    const escape = event => { if (event.key === 'Escape') { setOpenMenu(''); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [openMenu]);
  const item = (id, label) => <button type="button" onClick={() => { setOpenMenu(''); trigger.current?.focus(); onSelect(id); }}>{label}</button>;
  const settingsActive = openMenu === 'settings' || ['account', 'admin', 'updates'].includes(active);
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : theme === 'teal' ? Palette : Sparkle;
  const classicThemes = THEMES.filter(t => t.group === 'classic');
  const coolThemes = THEMES.filter(t => t.group === 'cool');
  const renderThemeBtn = t => (
    <button key={t.id} type="button" className={theme === t.id ? 'selected' : ''} onClick={() => { onThemeChange?.(t.id); setOpenMenu(''); }}>
      <span className={`theme-swatch swatch-${t.id}`} />
      <span className="theme-option-copy"><strong>{t.label}</strong><small>{t.desc}</small></span>
      {theme === t.id && <Check size={14} weight="bold" className="theme-check" />}
    </button>
  );
  return <div className="workspace-actions" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpenMenu(''); }}>
    {onTogglePlanDock && (
      <button
        type="button"
        className={`topbar-tool-button ${planDockOpen ? 'active' : ''} ${planOverdueCount > 0 ? 'has-overdue-plan' : ''}`}
        title={planOverdueCount > 0 ? `随行计划边栏（有 ${planOverdueCount} 项已过期，Alt+P 切换）` : `随行计划边栏（${planActiveCount} 项待办，Alt+P 切换）`}
        aria-label="切换随行计划边栏"
        aria-pressed={planDockOpen}
        onClick={() => { setOpenMenu(''); onTogglePlanDock(); }}
      >
        <CalendarCheck size={17} weight={planDockOpen || planOverdueCount > 0 ? 'fill' : 'regular'} />
        <span>计划</span>
        {planOverdueCount > 0 ? (
          <i className="topbar-badge is-danger" aria-label={`${planOverdueCount} 项计划已过期`}>{planOverdueCount > 99 ? '99+' : planOverdueCount}</i>
        ) : planActiveCount > 0 ? (
          <i className="topbar-badge is-soft" aria-label={`${planActiveCount} 项待办计划`}>{planActiveCount > 99 ? '99+' : planActiveCount}</i>
        ) : null}
      </button>
    )}
    {planOverdueCount > 0 && onOpenOverdueModal && (
      <button
        type="button"
        className="topbar-overdue-pill"
        title="查看并处理已过期计划"
        onClick={() => { setOpenMenu(''); onOpenOverdueModal(); }}
      >
        <span className="overdue-pulse-dot" aria-hidden="true" />
        <span>{planOverdueCount} 项过期</span>
      </button>
    )}
    {tools.filter(([, , , , allowDemo]) => !demo || allowDemo).map(([id, shortLabel, label, Icon]) => (
      <button key={id} type="button" className={`topbar-tool-button ${active === id ? 'active' : ''} ${id === 'devices' && extConnected ? 'is-ext-connected' : ''}`} title={id === 'devices' && extConnected ? `浏览器扩展已连接 (v${extVersion})` : label} aria-label={label} aria-pressed={active === id} onClick={() => { setOpenMenu(''); onSelect(id); }}>
        {id === 'devices' && extConnected ? <i className="ext-live-dot" aria-hidden="true" /> : <Icon size={17} />}
        <span>{id === 'devices' && extConnected ? `扩展 v${extVersion}` : shortLabel}</span>
        {id === 'notifications' && unreadNotifications > 0 && <i className="topbar-badge" aria-label={`${unreadNotifications} 条未读`}>{unreadNotifications > 99 ? '99+' : unreadNotifications}</i>}
      </button>
    ))}
    <div className="workspace-menu">
      <button type="button" className={`topbar-tool-button ${openMenu === 'theme' ? 'active' : ''}`} title="切换主题风格" aria-label="切换主题风格" aria-expanded={openMenu === 'theme'} onClick={() => setOpenMenu(v => v === 'theme' ? '' : 'theme')}>
        <ThemeIcon size={17} /><span>主题</span>
      </button>
      {openMenu === 'theme' && <div className="workspace-menu-panel theme-menu-panel">
        <div className="workspace-menu-group"><span>经典主题</span><div className="theme-grid">{classicThemes.map(renderThemeBtn)}</div></div>
        <div className="workspace-menu-group"><span>炫酷主题</span><div className="theme-grid">{coolThemes.map(renderThemeBtn)}</div></div>
      </div>}
    </div>
    <div className="workspace-menu">
      <button ref={trigger} type="button" className={`topbar-tool-button ${settingsActive ? 'active' : ''}`} title="工作台设置" aria-label="工作台设置" aria-expanded={!demo ? openMenu === 'settings' : undefined} onClick={() => { if (demo) onSelect('data'); else setOpenMenu(v => v === 'settings' ? '' : 'settings'); }}>
        <GearSix size={17} /><span>设置</span>
      </button>
      {!demo && openMenu === 'settings' && <div className="workspace-menu-panel">
        <div className="workspace-menu-group"><span>个人设置</span>{item('account', '账号与安全')}</div>
        {admin && <div className="workspace-menu-group"><span>系统管理</span>{item('admin', '用户管理')}{item('updates', '系统更新')}</div>}
      </div>}
    </div>
  </div>;
}

export function OrganizeShortcuts({ categories, collections, onSelect, onCollection }) {
  return <section className="organize-shortcuts organize-strip" aria-label="整理网站">
    <div className="organize-strip-left">
      <span className="organize-strip-label"><FolderSimple size={15} />工作集</span>
      <div className="collection-pills">
        {collections.map(group => <button key={group.id} type="button" onClick={() => onCollection(group.id)}>{group.name}</button>)}
        {!collections.length && <span className="organize-strip-empty">暂无工作集</span>}
      </div>
    </div>
    <div className="organize-strip-actions">
      <button type="button" className="text-button" onClick={() => onSelect('categories')}><Tag size={14} />管理分类 ({categories})</button>
      <button type="button" className="text-button" onClick={() => onSelect('collections')}><FolderSimple size={14} />管理工作集</button>
    </div>
  </section>;
}
