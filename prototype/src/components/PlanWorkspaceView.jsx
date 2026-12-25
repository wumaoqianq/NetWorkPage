import { useMemo, useState } from 'react';
import {
  ArrowRight, ArrowUpRight, CalendarBlank, CalendarCheck, CalendarPlus, CaretDown, CaretRight,
  Check, CheckCircle, ClockCountdown, Columns, Fire, ListChecks, MagnifyingGlass, PencilSimple,
  Play, Plus, PushPin, Repeat, Sparkle, Tag, Trash, WarningCircle, X,
} from '@phosphor-icons/react';
import { SiteIcon } from './SiteIcon.jsx';
import { PlanAttachmentStrip, PlanImageLightbox } from './PlanAttachments.jsx';
import {
  PLAN_PRIORITIES,
  PLAN_RECURRENCES,
  PLAN_STATUSES,
  classifyPlanBucket,
  filterPlans,
  formatRelativeDue,
  fromDatetimeLocalValue,
  groupPlans,
  presetDueIso,
  recurrenceLabel,
  subtaskProgress,
} from '../plans-model.js';

export function PlanWorkspaceView({
  plans = [],
  summary,
  sites = [],
  now,
  busyIds = new Set(),
  loading = false,
  error = '',
  onRefresh,
  onCreate,
  onUpdate,
  onDelete,
  onToggle,
  onToggleSubtask,
  onSnooze,
  onSnoozeAllOverdue,
  onEdit,
  onNewDetailed,
  onOpenSite,
}) {
  const [filter, setFilter] = useState('active'); // active | overdue | today | doing | done | all
  const [query, setQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [recurFilter, setRecurFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('');
  const [layoutMode, setLayoutMode] = useState('list'); // list | board
  const [doneCollapsed, setDoneCollapsed] = useState(true);
  const [expandedSubtasks, setExpandedSubtasks] = useState(() => new Set());
  const [previewImage, setPreviewImage] = useState(null);

  // 顶部极速创建条状态
  const [title, setTitle] = useState('');
  const [duePreset, setDuePreset] = useState('today'); // today | tomorrow | this_week | custom | none
  const [customDue, setCustomDue] = useState('');
  const [priority, setPriority] = useState('medium');
  const [recurrence, setRecurrence] = useState('none');
  const [linkedSiteId, setLinkedSiteId] = useState('');
  const [creating, setCreating] = useState(false);

  const activeSites = useMemo(() => sites.filter(s => !s.deleted), [sites]);
  const siteMap = useMemo(() => new Map(activeSites.map(s => [s.id, s])), [activeSites]);

  const allTags = useMemo(() => {
    const counts = new Map();
    for (const p of plans) {
      for (const t of p.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [plans]);

  const filtered = useMemo(
    () =>
      filterPlans(
        plans,
        {
          filter: layoutMode === 'board' && filter === 'active' ? 'all' : filter,
          query,
          priority: priorityFilter,
          recurrence: recurFilter,
          tag: tagFilter,
        },
        now,
      ),
    [plans, layoutMode, filter, query, priorityFilter, recurFilter, tagFilter, now],
  );

  const grouped = useMemo(() => groupPlans(filtered, now), [filtered, now]);

  const boardColumns = useMemo(() => {
    const cols = { todo: [], doing: [], done: [] };
    for (const p of filtered) {
      if (cols[p.status]) cols[p.status].push(p);
      else cols.todo.push(p);
    }
    return cols;
  }, [filtered]);

  function toggleSubtaskExpand(id) {
    setExpandedSubtasks(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitQuickCreate(event) {
    event.preventDefault();
    const clean = title.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      let dueAt = null;
      if (duePreset === 'custom') dueAt = fromDatetimeLocalValue(customDue);
      else if (duePreset !== 'none') dueAt = presetDueIso(duePreset);
      await onCreate({
        title: clean,
        priority,
        recurrence,
        dueAt,
        siteIds: linkedSiteId ? [linkedSiteId] : [],
      });
      setTitle('');
      setLinkedSiteId('');
      if (duePreset === 'custom') setCustomDue('');
    } finally {
      setCreating(false);
    }
  }

  const statCards = [
    { id: 'active', label: '全部待办', count: summary.active, tone: 'default', icon: ListChecks },
    { id: 'overdue', label: '已过期', count: summary.overdue, tone: summary.overdue > 0 ? 'danger' : 'muted', icon: WarningCircle },
    { id: 'today', label: '今日聚焦', count: summary.today + summary.overdue, tone: 'warm', icon: Fire },
    { id: 'doing', label: '进行中', count: summary.doing, tone: 'accent', icon: Play },
    { id: 'done', label: '已完成', count: summary.done, tone: 'success', icon: CheckCircle },
  ];

  function renderPlanCard(plan, compact = false) {
    const bucket = classifyPlanBucket(plan, now);
    const isDone = bucket === 'done';
    const isOverdue = bucket === 'overdue';
    const due = formatRelativeDue(plan.dueAt, now, isDone);
    const prog = subtaskProgress(plan);
    const busy = busyIds.has(plan.id);
    const linked = (plan.siteIds || []).map(id => siteMap.get(id)).filter(Boolean);
    const subOpen = expandedSubtasks.has(plan.id);

    return (
      <article
        key={plan.id}
        className={`plan-card prio-${plan.priority} ${isOverdue ? 'is-overdue' : ''} ${isDone ? 'is-done' : ''} ${compact ? 'is-board-card' : ''}`}
      >
        <div className="plan-card-main">
          <button
            type="button"
            className={`plan-check-circle ${isDone ? 'is-checked' : ''}`}
            disabled={busy}
            title={isDone ? '取消完成' : '标记完成'}
            aria-label={isDone ? `取消完成「${plan.title}」` : `标记「${plan.title}」已完成`}
            onClick={() => onToggle(plan, !isDone)}
          >
            <Check size={13} weight="bold" />
          </button>

          <div className="plan-card-content">
            <div className="plan-card-header">
              <div className="plan-card-title-wrap">
                {plan.pinned && !isDone && <PushPin size={13} weight="fill" className="plan-pin-icon" />}
                <button type="button" className="plan-card-title" onClick={() => onEdit(plan)}>
                  {plan.title}
                </button>
              </div>
              <div className="plan-card-badges">
                {plan.dueAt && (
                  <span className={`plan-due-badge tone-${due.tone}`}>
                    {isOverdue ? <ClockCountdown size={12} weight="bold" /> : <CalendarBlank size={12} />}
                    {due.label}
                  </span>
                )}
                {plan.recurrence && plan.recurrence !== 'none' && (
                  <span className="plan-meta-pill is-recur" title={`周期：${recurrenceLabel(plan.recurrence)}（完成后自动生成下期）`}>
                    <Repeat size={11} />{recurrenceLabel(plan.recurrence)}
                  </span>
                )}
                <span className={`plan-prio-pill prio-${plan.priority}`}>
                  {PLAN_PRIORITIES.find(p => p.id === plan.priority)?.short || '中'}优先
                </span>
              </div>
            </div>

            {plan.description && <p className="plan-card-desc">{plan.description}</p>}

            <PlanAttachmentStrip
              attachments={plan.attachments}
              compact={compact}
              onPreviewImage={setPreviewImage}
            />

            {(prog.total > 0 || linked.length > 0 || (plan.tags || []).length > 0) && (
              <div className="plan-card-meta-row">
                {prog.total > 0 && (
                  <button
                    type="button"
                    className="plan-subtask-pill"
                    aria-expanded={subOpen}
                    onClick={() => toggleSubtaskExpand(plan.id)}
                  >
                    {subOpen ? <CaretDown size={11} /> : <CaretRight size={11} />}
                    <span>子步骤 {prog.done}/{prog.total}</span>
                    <span className="plan-mini-bar"><i style={{ width: `${prog.pct}%` }} /></span>
                  </button>
                )}

                {linked.map(site => (
                  <button
                    key={site.id}
                    type="button"
                    className="plan-site-chip"
                    title={`一键打开关联网站：${site.name}`}
                    onClick={() => onOpenSite(site)}
                  >
                    <SiteIcon site={site} small />
                    <span>{site.name}</span>
                    <ArrowUpRight size={11} />
                  </button>
                ))}

                {(plan.tags || []).map(tag => (
                  <button
                    key={tag}
                    type="button"
                    className={`plan-tag-inline ${tagFilter === tag ? 'is-active' : ''}`}
                    onClick={() => setTagFilter(curr => (curr === tag ? '' : tag))}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            {subOpen && prog.total > 0 && (
              <ul className="plan-card-subtasks">
                {plan.subtasks.map(st => (
                  <li key={st.id} className={st.done ? 'is-done' : ''}>
                    <button
                      type="button"
                      className={`plan-mini-check ${st.done ? 'is-checked' : ''}`}
                      disabled={busy}
                      onClick={() => onToggleSubtask(plan, st.id)}
                    >
                      {st.done && <Check size={10} weight="bold" />}
                    </button>
                    <span>{st.title}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="plan-card-actions-bar">
              <div className="plan-card-quick-left">
                {isOverdue && (
                  <>
                    <button type="button" className="plan-mini-action is-accent" disabled={busy} onClick={() => onSnooze(plan, 'today')}>
                      顺延到今天
                    </button>
                    <button type="button" className="plan-mini-action" disabled={busy} onClick={() => onSnooze(plan, 'tomorrow')}>
                      明天
                    </button>
                    <button type="button" className="plan-mini-action" disabled={busy} onClick={() => onSnooze(plan, 'next_week')}>
                      下周
                    </button>
                  </>
                )}
                {!isDone && plan.status === 'todo' && (
                  <button
                    type="button"
                    className="plan-mini-action"
                    disabled={busy}
                    onClick={() => onUpdate(plan.id, { status: 'doing' }, `已开始「${plan.title}」`)}
                  >
                    <Play size={11} weight="fill" />开始进行
                  </button>
                )}
                {!isDone && plan.status === 'doing' && (
                  <button
                    type="button"
                    className="plan-mini-action"
                    disabled={busy}
                    onClick={() => onUpdate(plan.id, { status: 'todo' }, `已移回待办`)}
                  >
                    暂停回待办
                  </button>
                )}
              </div>

              <div className="plan-card-quick-right">
                {!isDone && (
                  <button
                    type="button"
                    className={`icon-button ${plan.pinned ? 'is-active-pin' : ''}`}
                    disabled={busy}
                    title={plan.pinned ? '取消置顶' : '置顶计划'}
                    onClick={() => onUpdate(plan.id, { pinned: !plan.pinned }, plan.pinned ? '已取消置顶' : '已置顶计划')}
                  >
                    <PushPin size={14} weight={plan.pinned ? 'fill' : 'regular'} />
                  </button>
                )}
                <button type="button" className="icon-button" disabled={busy} title="编辑计划" onClick={() => onEdit(plan)}>
                  <PencilSimple size={14} />
                </button>
                <button type="button" className="icon-button is-danger-hover" disabled={busy} title="删除计划" onClick={() => onDelete(plan.id)}>
                  <Trash size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </article>
    );
  }

  return (
    <div className="plans-page">
      <header className="plans-hero">
        <div>
          <h1>我的计划</h1>
          <p>按紧急度与周期有序推进，关联站内常用网站一键直达；所有计划严格归属当前账号。</p>
        </div>
        <div className="plans-hero-actions">
          {summary.overdue > 0 && (
            <button type="button" className="secondary-button is-danger-outline" onClick={() => onSnoozeAllOverdue('today')}>
              <CalendarPlus size={16} />一键顺延 {summary.overdue} 项过期到今天
            </button>
          )}
          <button type="button" className="primary-button" onClick={onNewDetailed}>
            <Plus size={16} weight="bold" />详细新建计划
          </button>
        </div>
      </header>

      <section className="plans-stat-grid" aria-label="计划统计与快捷筛选">
        {statCards.map(card => {
          const Icon = card.icon;
          const active = filter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              className={`plan-stat-card tone-${card.tone} ${active ? 'is-active' : ''}`}
              aria-pressed={active}
              onClick={() => setFilter(card.id)}
            >
              <div className="plan-stat-top">
                <span>{card.label}</span>
                <Icon size={18} weight={active ? 'fill' : 'duotone'} />
              </div>
              <strong>{card.count}</strong>
            </button>
          );
        })}
      </section>

      <form className="plan-composer" onSubmit={submitQuickCreate}>
        <div className="plan-composer-main">
          <CalendarCheck size={19} weight="duotone" className="plan-composer-icon" />
          <input
            type="text"
            maxLength={160}
            placeholder="记下你的下一个计划，例如：每周五检查服务器备份，回车直接添加…"
            value={title}
            onChange={e => setTitle(e.target.value)}
            disabled={creating}
          />
          <button type="submit" className="primary-button small-btn" disabled={creating || !title.trim()}>
            <Plus size={15} weight="bold" />添加计划
          </button>
        </div>
        <div className="plan-composer-controls">
          <div className="plan-preset-row">
            <span className="plan-control-label">截止</span>
            {[
              ['today', '今天'],
              ['tomorrow', '明天'],
              ['this_week', '本周日'],
              ['none', '无期限'],
              ['custom', '自定义'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`plan-chip-btn ${duePreset === id ? 'is-selected' : ''}`}
                onClick={() => setDuePreset(id)}
              >
                {label}
              </button>
            ))}
            {duePreset === 'custom' && (
              <input
                type="datetime-local"
                className="plan-inline-datetime"
                value={customDue}
                onChange={e => setCustomDue(e.target.value)}
                aria-label="自定义截止时间"
              />
            )}
          </div>

          <div className="plan-composer-selects">
            <select aria-label="优先级" value={priority} onChange={e => setPriority(e.target.value)}>
              {PLAN_PRIORITIES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <select aria-label="重复周期" value={recurrence} onChange={e => setRecurrence(e.target.value)}>
              {PLAN_RECURRENCES.map(r => <option key={r.id} value={r.id}>周期：{r.label}</option>)}
            </select>
            {activeSites.length > 0 && (
              <select aria-label="关联网站" value={linkedSiteId} onChange={e => setLinkedSiteId(e.target.value)}>
                <option value="">关联网站（可选）</option>
                {activeSites.slice(0, 80).map(site => (
                  <option key={site.id} value={site.id}>{site.name}</option>
                ))}
              </select>
            )}
          </div>
        </div>
      </form>

      <div className="plans-toolbar">
        <div className="plans-search-box">
          <MagnifyingGlass size={15} />
          <input
            type="text"
            placeholder="搜索计划标题、备注、子步骤或标签…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="icon-button" aria-label="清空计划搜索" onClick={() => setQuery('')}>
              <X size={13} />
            </button>
          )}
        </div>

        <div className="plans-filter-controls">
          <select aria-label="按优先级筛选" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)}>
            <option value="all">全部优先级</option>
            {PLAN_PRIORITIES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>

          <select aria-label="按周期筛选" value={recurFilter} onChange={e => setRecurFilter(e.target.value)}>
            <option value="all">全部周期</option>
            <option value="recurring">仅周期计划</option>
            {PLAN_RECURRENCES.filter(r => r.id !== 'none').map(r => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>

          <div className="view-toggle" role="group" aria-label="计划展示视图">
            <button
              type="button"
              title="智能分组列表"
              aria-label="智能分组列表"
              aria-pressed={layoutMode === 'list'}
              className={layoutMode === 'list' ? 'selected' : ''}
              onClick={() => setLayoutMode('list')}
            >
              <ListChecks size={17} />
            </button>
            <button
              type="button"
              title="三列看板视图"
              aria-label="三列看板视图"
              aria-pressed={layoutMode === 'board'}
              className={layoutMode === 'board' ? 'selected' : ''}
              onClick={() => setLayoutMode('board')}
            >
              <Columns size={17} />
            </button>
          </div>
        </div>
      </div>

      {allTags.length > 0 && (
        <div className="plans-tag-strip" role="group" aria-label="按标签筛选">
          <Tag size={14} className="plans-tag-strip-icon" />
          <button type="button" className={!tagFilter ? 'is-active' : ''} onClick={() => setTagFilter('')}>全部标签</button>
          {allTags.slice(0, 16).map(t => (
            <button key={t} type="button" className={tagFilter === t ? 'is-active' : ''} onClick={() => setTagFilter(curr => (curr === t ? '' : t))}>
              #{t}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="workspace-load-error" role="alert">
          <span>{error}</span>
          <button type="button" className="secondary-button" onClick={() => onRefresh()}>重试</button>
        </div>
      )}

      {loading && plans.length === 0 ? (
        <div className="workspace-loading"><p>正在载入你的计划…</p></div>
      ) : filtered.length === 0 ? (
        <div className="empty-state empty-results">
          <Sparkle size={30} weight="duotone" />
          <h3>{query || tagFilter || priorityFilter !== 'all' || recurFilter !== 'all' ? '当前筛选下没有匹配的计划' : filter === 'overdue' ? '太棒了，目前没有过期计划' : '这里还没有计划'}</h3>
          <p>{query || tagFilter ? '试试更换关键词或清空筛选条件。' : '在上方输入框快速创建一条计划，或点击「详细新建计划」补充子步骤与关联网站。'}</p>
          <div className="empty-actions">
            {(query || tagFilter || priorityFilter !== 'all' || recurFilter !== 'all' || filter !== 'active') ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => { setQuery(''); setTagFilter(''); setPriorityFilter('all'); setRecurFilter('all'); setFilter('active'); }}
              >
                重置筛选
              </button>
            ) : (
              <button type="button" className="primary-button" onClick={onNewDetailed}>
                <Plus size={16} />新建第一条计划
              </button>
            )}
          </div>
        </div>
      ) : layoutMode === 'board' ? (
        <section className="plans-board" aria-label="计划看板视图">
          {PLAN_STATUSES.map(col => {
            const items = boardColumns[col.id] || [];
            return (
              <div key={col.id} className={`plan-board-col status-${col.id}`}>
                <header className="plan-board-col-head">
                  <h2>{col.label}</h2>
                  <span>{items.length}</span>
                </header>
                <div className="plan-board-col-body">
                  {items.length > 0 ? (
                    items.map(plan => renderPlanCard(plan, true))
                  ) : (
                    <div className="plan-board-empty">暂无{col.label}计划</div>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ) : (
        <section className="plans-groups" aria-label="计划分组列表">
          {grouped
            .filter(section => section.items.length > 0)
            .map(section => {
              const isDoneSection = section.key === 'done';
              const collapsed = isDoneSection && filter !== 'done' && doneCollapsed;
              return (
                <div key={section.key} className={`plan-group tone-${section.tone}`}>
                  <header className="plan-group-head">
                    <button
                      type="button"
                      className="plan-group-title-btn"
                      onClick={() => isDoneSection && setDoneCollapsed(v => !v)}
                      disabled={!isDoneSection}
                    >
                      {isDoneSection && (collapsed ? <CaretRight size={14} /> : <CaretDown size={14} />)}
                      <i className={`plan-group-dot tone-${section.tone}`} />
                      <h2>{section.title}</h2>
                      <span className="plan-group-count">{section.items.length}</span>
                    </button>
                    {section.key === 'overdue' && (
                      <button type="button" className="text-button is-danger" onClick={() => onSnoozeAllOverdue('today')}>
                        <CalendarPlus size={14} />全部顺延到今天
                      </button>
                    )}
                  </header>
                  {!collapsed && (
                    <div className="plan-group-list">
                      {section.items.map(plan => renderPlanCard(plan, false))}
                    </div>
                  )}
                </div>
              );
            })}
        </section>
      )}
      <PlanImageLightbox image={previewImage} onClose={() => setPreviewImage(null)} />
    </div>
  );
}
