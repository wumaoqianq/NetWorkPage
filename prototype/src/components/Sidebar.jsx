import { Archive, CalendarCheck, EnvelopeSimple, FolderSimple, GearSix, House, Plus, SidebarSimple, Stack, Tag, Trash, SquaresFour, X } from '@phosphor-icons/react';
import { UserAvatar } from './UserAvatar.jsx';

const navigation = [
  ['home', '我的工作台', House],
  ['plans', '我的计划', CalendarCheck],
  ['all', '全部网站', SquaresFour],
  ['deployments', '我的部署', Stack],
  ['inbox', '通信箱', EnvelopeSimple],
  ['collections', '工作集', FolderSimple],
];

export function Sidebar({
  view,
  category,
  categories = [],
  counts = {},
  navCounts = {},
  user,
  demo,
  collapsed = false,
  drawerOpen = false,
  onNavigate,
  onToggleCollapse,
  inboxCount,
  planActiveCount = 0,
  planOverdueCount = 0,
  onClose,
  onSettings,
  onManage,
}) {
  const item = (key, label, Icon, extra = {}) => {
    const active = view === key && !category;
    const countVal = extra.count ?? navCounts[key] ?? 0;
    return (
      <button
        key={key}
        type="button"
        title={label}
        aria-label={extra.ariaLabel || label}
        onClick={() => onNavigate(key)}
        className={`nav-item ${active ? 'active' : ''}`}
        aria-current={active ? 'page' : undefined}
      >
        <Icon size={18} weight={active ? 'fill' : 'regular'} />
        <span>{label}</span>
        {countVal > 0 && (
          <span
            className={`count-badge ${extra.badgeClass || (key === 'inbox' ? 'is-accent' : '')}`}
            title={extra.badgeTitle}
            aria-label={extra.badgeAria || `${countVal} 条`}
          >
            {countVal}
          </span>
        )}
      </button>
    );
  };

  return <>
    {drawerOpen && <button type="button" className="sidebar-backdrop" aria-label="关闭导航" onClick={onClose} />}
    <aside className={`sidebar ${collapsed ? 'rail' : ''} ${drawerOpen ? 'expanded' : ''}`} aria-label="主导航">
      <div className="sidebar-top-scroll">
        <div className="sidebar-brand-row">
          <a className="brand" href="#" title="网站工作台" onClick={event => { event.preventDefault(); onNavigate('home'); }}>
            <img className="brand-mark" src="/assets/workspace-mark.svg" alt="" />
            <span className="brand-text"><strong>网站工作台</strong></span>
          </a>
          {onToggleCollapse && (
            <button
              type="button"
              className="icon-button sidebar-collapse-btn"
              title={collapsed ? '展开侧栏' : '收起侧栏'}
              aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
              aria-expanded={!collapsed}
              onClick={onToggleCollapse}
            >
              <SidebarSimple size={18} />
            </button>
          )}
          <button type="button" className="icon-button mobile-close" onClick={onClose} aria-label="关闭导航"><X size={18} /></button>
        </div>

        <nav className="main-navigation" aria-label="主要导航">
          {/* 「我的工作台」与「全部网站」计数相同，只在全部网站上显示，避免重复数字 */}
          {navigation.map(([key, label, Icon]) => {
            if (key === 'plans') {
              const hasOverdue = planOverdueCount > 0;
              return item(key, label, Icon, {
                count: hasOverdue ? planOverdueCount : planActiveCount,
                badgeClass: hasOverdue ? 'is-danger' : 'is-accent',
                badgeTitle: hasOverdue ? `${planOverdueCount} 项计划已过期` : `${planActiveCount} 项待办计划`,
                badgeAria: hasOverdue ? `${planOverdueCount} 项已过期` : `${planActiveCount} 项待办`,
              });
            }
            return item(key, label, Icon, { count: key === 'inbox' ? inboxCount : key === 'home' ? 0 : navCounts[key] });
          })}
        </nav>

        <div className="nav-divider" />

        <div className="nav-section-heading">
          <p className="nav-label">分类目录</p>
          <button type="button" className="icon-button nav-add-btn" title="管理或新增分类" aria-label="管理侧栏分类" onClick={onManage}>
            <Plus size={15} weight="bold" />
          </button>
        </div>

        <nav className="sidebar-categories" aria-label="网站分类">
          {categories.map(name => (
            <button
              key={name}
              type="button"
              title={name}
              aria-label={`${name}（${counts[name] || 0} 条）`}
              onClick={() => onNavigate('all', name)}
              className={`nav-item ${category === name ? 'active' : ''}`}
              aria-current={category === name ? 'page' : undefined}
            >
              <Tag size={16} weight={category === name ? 'fill' : 'regular'} />
              <span>{name}</span>
              {counts[name] > 0 && <span className="count-badge is-plain">{counts[name]}</span>}
            </button>
          ))}
        </nav>

        <div className="secondary-nav">
          {item('archive', '归档网站', Archive)}
          {item('trash', '回收站', Trash)}
        </div>
      </div>

      <div className="sidebar-profile-dock">
        <button type="button" className="profile" onClick={() => onSettings('account')} title={user?.name || user?.email || '我的账号'} aria-label="账号与设置">
          <UserAvatar user={user} size={34} />
          <span className="profile-copy">
            <strong>{user?.name || user?.email || '我的账号'}</strong>
            <small>
              <em className={`profile-role-pill ${user?.isAdmin && !demo ? 'is-admin' : ''}`}>
                {demo ? '演示模式' : user?.isAdmin ? '管理员' : '个人空间'}
              </em>
            </small>
          </span>
          <GearSix className="profile-gear" size={17} />
        </button>
      </div>
    </aside>
  </>;
}
