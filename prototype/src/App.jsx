import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowSquareOut, CheckCircle, List, MagnifyingGlass, Plus, SquaresFour, X } from '@phosphor-icons/react';
import { api } from './api.js';
import { viewMeta } from './data.js';
import { buildCategoryChips, filterSites, getDefaultEndpoint } from './model.js';
import { resolveSidebarLayout } from './layout.js';
import { SORT_OPTIONS } from './layout-preferences.js';
import { useWorkspace } from './useWorkspace.js';
import { useViewport } from './useViewport.js';
import { useLayoutPreferences } from './useLayoutPreferences.js';
import { useTheme } from './useTheme.js';
import { Sidebar } from './components/Sidebar.jsx';
import { SiteDetail } from './components/SiteDetail.jsx';
import { SiteForm } from './components/SiteForm.jsx';
import { SettingsDialog } from './components/SettingsDialog.jsx';
import { CollectionMembers } from './components/CollectionMembers.jsx';
import { OrganizeShortcuts, WorkspaceActions } from './components/WorkspaceActions.jsx';
import { WorkspaceContent } from './components/WorkspaceContent.jsx';
import { MailboxView } from './components/MailboxView.jsx';
import { ComposeMailDialog } from './components/ComposeMailDialog.jsx';
import { Dialog } from './components/Dialog.jsx';
import { ScreenshotViewer } from './components/ScreenshotViewer.jsx';
import { DisplaySettings } from './components/DisplaySettings.jsx';
import { useCardPreferences } from './useCardPreferences.js';
import { modalManager } from './dialogStack.js';
import { useExtensionPresence } from './useExtensionPresence.js';
import { ExtensionInstallNotice } from './components/ExtensionInstallNotice.jsx';
import { usePlans } from './usePlans.js';
import { PlanDock } from './components/PlanDock.jsx';
import { PlanWorkspaceView } from './components/PlanWorkspaceView.jsx';
import { PlanEditorDialog } from './components/PlanEditorDialog.jsx';
import { OverduePlansModal } from './components/OverduePlansModal.jsx';

const formatDay = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' });
};

export function App({ demo = false, user, onUserUpdate, onLogout }) {
  const workspace = useWorkspace({ demo });
  const { theme, setTheme } = useTheme({ user, demo, onUserUpdate, onError: workspace.setToast });
  const extensionPresence = useExtensionPresence(!demo);
  const [extensionRelease, setExtensionRelease] = useState(null);
  useEffect(() => {
    if (demo) return;
    api.request('/api/extension/release').then(setExtensionRelease).catch(() => {});
  }, [demo]);
  const cardPreferences = useCardPreferences({ user, demo, onError: workspace.setToast });
  const layout = useLayoutPreferences({ user, demo, onError: workspace.setToast });
  const viewport = useViewport();
  const sidebar = resolveSidebarLayout({ viewportWidth: viewport.width, preference: layout.sidebar });
  const plans = usePlans({ user, demo, viewportWidth: viewport.width, syncRevision: workspace.syncRevision, notify: workspace.setToast });
  const [view, setView] = useState('home');
  const [planEditor, setPlanEditor] = useState(null);
  const [category, setCategory] = useState('');
  const [chip, setChip] = useState('全部');
  const [query, setQuery] = useState('');
  const [collection, setCollection] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detailId, setDetailId] = useState(() => new URLSearchParams(location.search).get('site'));
  const [editor, setEditor] = useState(null);
  const [settings, setSettings] = useState(() => new URLSearchParams(location.search).get('settings') || false);
  const [memberGroup, setMemberGroup] = useState(null);
  const [composeState, setComposeState] = useState(null);
  const [initialMailId, setInitialMailId] = useState(null);
  const [pendingOpen, setPendingOpen] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [pendingPreview, setPendingPreview] = useState(null);
  const [screenshotId, setScreenshotId] = useState(null);
  const search = useRef(null);
  const desktopSidebar = sidebar.mode !== 'drawer';
  const closeDetail = useCallback(() => {
    setDetailId(null);
    const parameters = new URLSearchParams(location.search); parameters.delete('site');
    history.replaceState({}, '', `${location.pathname}${parameters.size ? `?${parameters}` : ''}`);
  }, []);
  const closeEditor = useCallback(() => setEditor(null), []);
  const closeSettings = useCallback(() => {
    setSettings(false);
    const parameters = new URLSearchParams(location.search); parameters.delete('settings');
    history.replaceState({}, '', `${location.pathname}${parameters.size ? `?${parameters}` : ''}`);
  }, []);
  function showDetails(site) {
    setDetailId(site.id);
    const parameters = new URLSearchParams(location.search); parameters.set('site', site.id);
    history.replaceState({}, '', `${location.pathname}?${parameters}`);
  }
  const closeOpen = useCallback(() => setPendingOpen(null), []);
  const closeDelete = useCallback(() => setPendingDelete(null), []);
  const closePreview = useCallback(() => setPendingPreview(null), []);
  const closeScreenshot = useCallback(() => setScreenshotId(null), []);
  const guide = useCallback(() => { setDetailId(null); setScreenshotId(null); setSettings('devices'); }, []);
  const openShareMail = useCallback(site => {
    if (demo) { workspace.setToast('登录后可使用站内邮箱向好友分享网站'); return; }
    setComposeState({ subject: `分享网站：${site.name}`, siteIds: [site.id] });
  }, [demo, workspace]);
  useEffect(() => {
    const hotkey = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!modalManager.hasOpen()) search.current?.focus();
      } else if (event.altKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (!modalManager.hasOpen()) plans.toggleDock();
      }
    };
    window.addEventListener('keydown', hotkey);
    return () => window.removeEventListener('keydown', hotkey);
  }, [plans.toggleDock]);
  useEffect(() => {
    if (category && !workspace.categories.includes(category)) setCategory('');
    if (chip !== '全部' && !workspace.categories.includes(chip)) setChip('全部');
  }, [workspace.categories, category, chip]);
  useEffect(() => {
    if (collection && !workspace.collections.some(group => group.id === collection)) setCollection('');
  }, [collection, workspace.collections]);
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); setDrawerOpen(false); } };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [drawerOpen]);
  function navigate(nextView, nextCategory = '') {
    closeSettings();
    setView(nextView); setCategory(nextCategory); setQuery(''); setChip('全部'); setCollection(''); setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function toggleSidebar() {
    if (!desktopSidebar) setDrawerOpen(current => !current);
    else layout.setSidebar(sidebar.collapsed ? 'expanded' : 'collapsed');
  }
  function open(site, endpoint) {
    if (site.deleted) { setDetailId(site.id); return; }
    if (!endpoint && site.endpoints.length > 1) { showDetails(site); return; }
    const entry = endpoint || getDefaultEndpoint(site);
    const hostname = new URL(entry.url).hostname;
    if (entry.scope !== '公网' || hostname.endsWith('.example.com') || hostname === 'example.com' || hostname === 'localhost' || /^(127\.|192\.168\.|10\.)/.test(hostname)) setPendingOpen({ site, entry });
    else workspace.visit(site, entry);
  }
  function edit(site) { setDetailId(null); setEditor(site); }
  const visible = useMemo(() => filterSites(workspace.sites, { view, query, category, chip, collection, sort: layout.sort }), [workspace.sites, view, query, category, chip, collection, layout.sort]);
  const categoryCounts = useMemo(() => {
    const counts = {};
    for (const site of filterSites(workspace.sites, { view: 'home' })) counts[site.category || '未分类'] = (counts[site.category || '未分类'] || 0) + 1;
    return counts;
  }, [workspace.sites]);
  const chipGroups = useMemo(() => buildCategoryChips(workspace.sites, { categories: workspace.categories, view, collection }), [workspace.sites, workspace.categories, view, collection]);
  const homeSites = useMemo(() => filterSites(workspace.sites, { view: 'home' }), [workspace.sites]);
  const navCounts = useMemo(() => ({
    home: homeSites.length,
    all: homeSites.length,
    deployments: filterSites(workspace.sites, { view: 'deployments' }).length,
    collections: workspace.collections.length,
    archive: filterSites(workspace.sites, { view: 'archive' }).length,
    trash: filterSites(workspace.sites, { view: 'trash' }).length,
  }), [workspace.sites, homeSites.length, workspace.collections.length]);
  const latestUpdated = homeSites.reduce((latest, site) => site.updatedAt && String(site.updatedAt) > String(latest || '') ? site.updatedAt : latest, '');
  const selected = workspace.sites.find(site => site.id === detailId);
  const screenshotSite = workspace.sites.find(site => site.id === screenshotId);
  const meta = viewMeta[view];
  const title = workspace.collections.find(group => group.id === collection)?.name || category || (view === 'home' ? '我的工作台' : meta[2]);
  const subtitle = view === 'inbox' ? meta[1] : category ? `「${category}」中有 ${visible.length} 个网站` : view === 'home'
    ? `共 ${homeSites.length} 个网站${latestUpdated ? ` · 最近更新 ${formatDay(latestUpdated)}` : ''}`
    : `${meta[1]} · ${visible.length} 个网站`;
  const isCollectionOverview = view === 'collections' && !collection && !query && chip === '全部';
  const statusPending = workspace.loading || workspace.refreshing || workspace.pending > 0;
  const statusText = demo ? `共 ${homeSites.length} 个站点已纳管 · 交互演示模式` : workspace.loading ? '正在载入…' : workspace.error ? '连接异常，可重试' : workspace.refreshing ? '正在同步最新资料…' : statusPending ? '正在保存…' : `共 ${homeSites.length} 个站点已纳管 · 私有网站库已连接`;
  const inboxBadge = (workspace.counts?.unreadMail || 0) + (workspace.counts?.pendingFriends || 0);
  const allPlanTags = useMemo(() => {
    const set = new Set();
    for (const p of plans.plans) for (const t of p.tags || []) set.add(t);
    return [...set];
  }, [plans.plans]);
  const planDockOverlay = viewport.width < 1280;
  const showPlanDock = view !== 'plans' && plans.dockOpen;
  return <div className={`app-shell ${sidebar.mode === 'rail' ? 'rail' : ''}`}>
    <Sidebar
      view={view}
      category={category}
      categories={workspace.categories}
      counts={categoryCounts}
      navCounts={navCounts}
      user={user}
      demo={demo}
      collapsed={sidebar.mode === 'rail'}
      drawerOpen={drawerOpen}
      onNavigate={navigate}
      onToggleCollapse={desktopSidebar ? toggleSidebar : undefined}
      inboxCount={inboxBadge}
      planActiveCount={plans.summary.active}
      planOverdueCount={plans.summary.overdue}
      onClose={() => setDrawerOpen(false)}
      onSettings={next => { setDrawerOpen(false); setSettings(next); }}
      onManage={() => setSettings('categories')}
    />
    <div className="main-area">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="icon-button mobile-menu" aria-label="展开导航" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><List size={21} /></button>
          {view !== 'inbox' && view !== 'plans' ? (
            <div className="search-field topbar-search">
              <MagnifyingGlass size={17} />
              <input
                ref={search}
                value={query}
                onChange={event => { setQuery(event.target.value); if (event.target.value && chip !== '全部') setChip('全部'); }}
                onKeyDown={event => { if (event.key === 'Escape' && query && !modalManager.hasOpen()) { event.stopPropagation(); setQuery(''); } }}
                aria-label="搜索网站"
                placeholder="搜索名称、网址或用途"
              />
              {query ? (
                <button type="button" className="icon-button" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>
              ) : (
                <kbd>Ctrl+K</kbd>
              )}
            </div>
          ) : (
            <div className="breadcrumb">
              <span>我的空间</span><span className="breadcrumb-slash">/</span><strong>{meta[2]}</strong>
            </div>
          )}
        </div>
        <div className="topbar-actions">
          <WorkspaceActions
            demo={demo}
            admin={!demo && user.isAdmin}
            active={typeof settings === 'string' ? settings : ''}
            unreadNotifications={workspace.counts?.unreadNotifications || 0}
            planDockOpen={showPlanDock}
            planOverdueCount={plans.summary.overdue}
            planActiveCount={plans.summary.active}
            onTogglePlanDock={view === 'plans' ? undefined : plans.toggleDock}
            onOpenOverdueModal={plans.openOverdueModal}
            extensionPresence={extensionPresence}
            theme={theme}
            onThemeChange={setTheme}
            onSelect={setSettings}
          />
          {view === 'plans' ? (
            <button type="button" className="primary-button topbar-add-button" aria-label="新建计划" onClick={() => setPlanEditor({})}><Plus size={17} weight="bold" /><span className="topbar-add-label">新建计划</span></button>
          ) : (
            <button type="button" className="primary-button topbar-add-button" aria-label="收藏网站" onClick={() => setEditor({})}><Plus size={17} weight="bold" /><span className="topbar-add-label">收藏网站</span></button>
          )}
        </div>
      </header>
      <div className={`workspace-stage ${showPlanDock && !planDockOverlay ? 'has-plan-dock' : ''}`}>
      <main className="workspace">
        <div className="workspace-container">
          {view === 'inbox' ? (
            <>
              <div className="hero-copy workspace-heading"><h1>{title}</h1><p>{subtitle}</p></div>
              <MailboxView workspace={workspace} user={user} demo={demo} initialMailId={initialMailId} onClearInitialMail={() => setInitialMailId(null)} onCompose={opts => setComposeState(opts || {})} />
            </>
          ) : view === 'plans' ? (
            <PlanWorkspaceView
              plans={plans.plans}
              summary={plans.summary}
              sites={workspace.sites}
              now={plans.now}
              busyIds={plans.busyIds}
              loading={plans.loading}
              error={plans.error}
              onRefresh={() => plans.refresh()}
              onCreate={plans.createPlan}
              onUpdate={plans.updatePlan}
              onDelete={plans.deletePlan}
              onToggle={plans.togglePlan}
              onToggleSubtask={plans.toggleSubtask}
              onSnooze={plans.snoozePlan}
              onSnoozeAllOverdue={plans.snoozeAllOverdue}
              onEdit={plan => setPlanEditor(plan)}
              onNewDetailed={() => setPlanEditor({})}
              onOpenSite={site => open(site)}
            />
          ) : (
            <>
              <ExtensionInstallNotice visible={!demo && view === 'home'} presence={extensionPresence} release={extensionRelease} onGuide={guide} />
              <header className="workspace-bar">
                <div className="workspace-bar-left">
                  <div className="workspace-title-group">
                    <h1>{title}</h1>
                    <span className="workspace-count-pill">{visible.length} 个站点</span>
                  </div>
                  {!isCollectionOverview && (
                    <div className="filter-chips-wrap">
                      <div className="filter-chips" role="group" aria-label="按分类筛选">
                        {chipGroups.chips.map(item => {
                          const selectedChip = chip === item.label || (item.label !== '全部' && category === item.label);
                          return (
                            <button type="button" key={item.label} aria-pressed={selectedChip} className={selectedChip ? 'selected' : ''} onClick={() => { setChip(item.label); setCategory(''); }}>
                              {selectedChip && <i className="chip-active-dot" aria-hidden="true" />}
                              <span>{item.label}</span>
                              <span className="chip-count">{item.count}</span>
                            </button>
                          );
                        })}
                      </div>
                      {chipGroups.overflow.length > 0 && (
                        <details className="more-categories">
                          <summary>更多<Chevron /></summary>
                          <div className="more-categories-menu" role="menu">
                            {chipGroups.overflow.map(item => (
                              <button type="button" role="menuitem" key={item.label} onClick={event => { setChip(item.label); setCategory(''); event.currentTarget.closest('details')?.removeAttribute('open'); }}>
                                <span>{item.label}</span><small>{item.count}</small>
                              </button>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
                <div className="view-tools">
                  {!demo && view === 'collections' && (
                    <button type="button" className="secondary-button small-btn" onClick={() => setSettings('collections')}><Plus size={14} />管理工作集</button>
                  )}
                  {collection && !demo && (
                    <button type="button" className="primary-button small-btn" onClick={() => setMemberGroup(workspace.collections.find(group => group.id === collection))}>选择成员</button>
                  )}
                  {collection && (
                    <button type="button" className="text-button" onClick={() => setCollection('')}>返回全部工作集</button>
                  )}
                  {!isCollectionOverview && (
                    <>
                      <label className="sort-control">
                        <select value={layout.sort} onChange={event => layout.setSort(event.target.value)} aria-label="排序方式">
                          {SORT_OPTIONS.map(option => <option key={option.id} value={option.id}>排序：{option.label}</option>)}
                        </select>
                      </label>
                      <DisplaySettings preference={cardPreferences} layout={{ collapsed: sidebar.collapsed, setSidebar: layout.setSidebar }} desktop={desktopSidebar} />
                      <div className="view-toggle" role="group" aria-label="展示方式">
                        <button type="button" aria-label="卡片视图" aria-pressed={layout.mode === 'grid'} className={layout.mode === 'grid' ? 'selected' : ''} onClick={() => layout.setMode('grid')}><SquaresFour size={17} /></button>
                        <button type="button" aria-label="列表视图" aria-pressed={layout.mode === 'list'} className={layout.mode === 'list' ? 'selected' : ''} onClick={() => layout.setMode('list')}><List size={17} /></button>
                      </div>
                    </>
                  )}
                </div>
              </header>

              {!demo && view === 'home' && !query && (
                <OrganizeShortcuts categories={workspace.categories.length} collections={workspace.collections} onSelect={setSettings} onCollection={id => { navigate('collections'); setCollection(id); }} />
              )}

              {workspace.loading && !workspace.sites.length ? <div className="workspace-loading" role="status"><p>正在载入你的网站资料…</p><div className="skeleton-grid">{Array.from({ length: 6 }, (_, index) => <div className="skeleton-card" key={index} />)}</div></div>
                : workspace.error && !workspace.sites.length ? <div className="workspace-load-error" role="alert"><span>{workspace.error}</span><button type="button" className="secondary-button" onClick={() => workspace.refresh().catch(() => {})}>重试</button></div>
                  : <WorkspaceContent sites={workspace.sites} visible={visible} recent={workspace.recent} collections={workspace.collections} view={view} query={query} chip={chip} category={category} collection={collection} mode={layout.mode} sort={layout.sort} cardTarget={cardPreferences.target} onSelectCollection={setCollection} onGoHome={() => navigate('home')} onDetails={showDetails} onOpen={open} onEdit={edit} onPatch={workspace.patch} onRemove={setPendingDelete} onClear={() => { setQuery(''); setChip('全部'); setCategory(''); setCollection(''); }} onAdd={() => setEditor({})} onGuide={guide} onRemovePreview={setPendingPreview} onViewScreenshot={site => setScreenshotId(site.id)} onRefreshIcon={workspace.refreshIcon} onShareMail={openShareMail} />}
            </>
          )}
          <footer className="workspace-footer">
            <button type="button" onClick={() => setSettings(true)}>
              <span className={`workspace-status-dot ${workspace.error ? 'error' : statusPending ? 'pending' : ''}`} />
              {statusText}
            </button>
            {latestUpdated && !demo && <span className="workspace-footer-meta">最近更新 {formatDay(latestUpdated)}</span>}
          </footer>
        </div>
      </main>
      <PlanDock
        open={showPlanDock}
        overlay={planDockOverlay}
        plans={plans.plans}
        summary={plans.summary}
        sites={workspace.sites}
        now={plans.now}
        busyIds={plans.busyIds}
        onClose={() => plans.setDockOpen(false)}
        onOpenFull={() => navigate('plans')}
        onCreate={plans.createPlan}
        onToggle={plans.togglePlan}
        onToggleSubtask={plans.toggleSubtask}
        onSnooze={plans.snoozePlan}
        onSnoozeAllOverdue={plans.snoozeAllOverdue}
        onEdit={plan => setPlanEditor(plan)}
        onOpenSite={site => open(site)}
      />
      </div>
    </div>
    {planEditor && (
      <PlanEditorDialog
        plan={planEditor.id ? planEditor : null}
        sites={workspace.sites}
        allTags={allPlanTags}
        onClose={() => setPlanEditor(null)}
        onSave={payload => (planEditor.id ? plans.updatePlan(planEditor.id, payload, '计划已保存') : plans.createPlan(payload))}
        onDelete={planEditor.id ? plans.deletePlan : undefined}
      />
    )}
    {plans.overdueModalOpen && plans.overduePlans.length > 0 && (
      <OverduePlansModal
        plans={plans.overduePlans}
        sites={workspace.sites}
        user={user}
        demo={demo}
        now={plans.now}
        busyIds={plans.busyIds}
        onToggle={plans.togglePlan}
        onSnooze={plans.snoozePlan}
        onSnoozeAll={plans.snoozeAllOverdue}
        onEdit={plan => setPlanEditor(plan)}
        onOpenSite={site => open(site)}
        onGoPlans={() => navigate('plans')}
        onDismissToday={plans.dismissOverdueToday}
        onClose={plans.closeOverdueModal}
      />
    )}
    {selected && <SiteDetail site={selected} demo={demo} onClose={closeDetail} onEdit={edit} onOpen={open} onPatch={workspace.patch} notify={workspace.setToast} onRefresh={workspace.refresh} onRefreshIcon={workspace.refreshIcon} onRefetchIcon={workspace.refetchIcon} onUploadIcon={workspace.uploadLocalIcon} />}
    {editor && <SiteForm site={editor.id ? editor : null} initialCategory={category || (chip === '全部' ? '' : chip)} initialCollection={collection}
      categories={workspace.categories} collections={workspace.collections} demo={demo} onClose={closeEditor} onSave={workspace.save}
      onViewScreenshot={site => setScreenshotId(site.id)} onRefreshIcon={workspace.refreshIcon} onUploadIcon={workspace.uploadLocalIcon} onRefreshOrganization={workspace.refresh} />}
    {screenshotSite && <ScreenshotViewer site={screenshotSite} onClose={closeScreenshot} onRefreshMetadata={workspace.refresh} onGuide={guide} />}
    {settings && <SettingsDialog workspace={workspace} user={user} onUserUpdate={onUserUpdate} demo={demo} extensionPresence={extensionPresence} initialTab={typeof settings === 'string' ? settings : 'data'} onClose={closeSettings} onSelect={setSettings} onLogout={onLogout} onOpenSite={showDetails} onVisitSite={open} onOpenMail={id => { setInitialMailId(id); navigate('inbox'); }} />}
    {composeState && <ComposeMailDialog workspace={workspace} initialRecipient={composeState.recipient || ''} initialSubject={composeState.subject || ''} initialSiteIds={composeState.siteIds || []} onClose={() => setComposeState(null)} onSent={composeState.onSent} />}
    {memberGroup && <CollectionMembers group={memberGroup} sites={workspace.sites} onClose={() => setMemberGroup(null)} onRefresh={workspace.refresh} />}
    {pendingOpen && <Dialog title="确认访问入口" onClose={closeOpen}><div className="confirm-body"><p>你即将打开 <strong>{pendingOpen.site.name}</strong> 的「{pendingOpen.entry.label}」。</p><code className="url-preview">{pendingOpen.entry.url}</code><p className="muted">{pendingOpen.entry.url.includes('example.com') ? '这是保留的示例地址，用于展示云端入口。你可以先编辑成自己的地址。' : `访问条件：${pendingOpen.entry.scope}。本机地址指向当前设备，局域网地址需要连接对应网络。`}</p></div><footer className="dialog-actions"><button type="button" className="secondary-button" onClick={closeOpen}>取消</button><button type="button" className="primary-button" onClick={() => { workspace.visit(pendingOpen.site, pendingOpen.entry); setPendingOpen(null); }}><ArrowSquareOut size={17} />继续打开</button></footer></Dialog>}
    {pendingDelete && <Dialog title="永久删除这个网站？" onClose={closeDelete}><div className="confirm-body"><p>「{pendingDelete.name}」的资料将永久删除，此操作无法撤销。</p></div><footer className="dialog-actions"><button type="button" className="secondary-button" onClick={closeDelete}>取消</button><button type="button" className="danger-button" onClick={async () => { if (await workspace.remove(pendingDelete.id)) setPendingDelete(null); }}>确认删除</button></footer></Dialog>}
    {pendingPreview && <Dialog title="移除这张截图？" onClose={closePreview}><div className="confirm-body"><p>只会移除「{pendingPreview.name}」的当前预览图，网站名称、地址、简介和备注都会保留。</p></div><footer className="dialog-actions"><button type="button" className="secondary-button" onClick={closePreview}>取消</button><button type="button" className="danger-button" onClick={async () => { if (await workspace.removePreview(pendingPreview)) setPendingPreview(null); }}>确认移除截图</button></footer></Dialog>}
    {workspace.toast && <div className="toast" role="status"><CheckCircle size={20} weight="fill" />{workspace.toast}</div>}
  </div>;
}

function Chevron() {
  return <svg width="12" height="12" viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="m213.66 101.66-80 80a8 8 0 0 1-11.32 0l-80-80A8 8 0 0 1 53.66 90.34L128 164.69l74.34-74.35a8 8 0 0 1 11.32 11.32Z" /></svg>;
}
