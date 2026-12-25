import { useMemo, useState } from 'react';
import {
  ArrowRight, ArrowUpRight, CalendarCheck, CalendarPlus, CaretDown, CaretLeft, CaretRight, Check,
  ClockCountdown, PencilSimple, Plus, PushPin, Repeat, SidebarSimple, Sparkle, WarningCircle, X,
} from '@phosphor-icons/react';
import { SiteIcon } from './SiteIcon.jsx';
import { PlanAttachmentStrip, PlanImageLightbox } from './PlanAttachments.jsx';
import {
  classifyPlanBucket,
  formatRelativeDue,
  presetDueIso,
  recurrenceLabel,
  sortPlans,
  subtaskProgress,
} from '../plans-model.js';

export function PlanDock({
  visible = true,
  open = false,
  overlay = false,
  plans = [],
  summary,
  sites = [],
  now,
  busyIds = new Set(),
  onToggleOpen,
  onClose,
  onOpenOverdueModal,
  onOpenFull,
  onCreate,
  onToggle,
  onToggleSubtask,
  onSnooze,
  onSnoozeAllOverdue,
  onEdit,
  onOpenSite,
}) {
  const [tab, setTab] = useState('focus'); // focus | active | done
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDue, setQuickDue] = useState('today'); // today | tomorrow | none
  const [quickPrio, setQuickPrio] = useState('medium');
  const [quickBusy, setQuickBusy] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);

  const siteMap = useMemo(() => new Map(sites.map(s => [s.id, s])), [sites]);

  const { overdueList, focusList, activeList, doneList } = useMemo(() => {
    const sorted = sortPlans(plans, now);
    const overdue = [];
    const focus = [];
    const active = [];
    const done = [];
    for (const p of sorted) {
      const b = classifyPlanBucket(p, now);
      if (b === 'done') {
        done.push(p);
      } else {
        active.push(p);
        if (b === 'overdue') overdue.push(p);
        else if (b === 'today' || p.status === 'doing' || p.pinned) focus.push(p);
      }
    }
    return { overdueList: overdue, focusList: focus, activeList: active, doneList: done };
  }, [plans, now]);

  const todayDoneCount = useMemo(() => {
    const today = new Date(now);
    return plans.filter(p => {
      if (p.status !== 'done' || !p.completedAt) return false;
      const d = new Date(p.completedAt);
      return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
    }).length;
  }, [plans, now]);

  const todayTotalTarget = todayDoneCount + summary.overdue + summary.today;
  const todayPct = todayTotalTarget > 0 ? Math.min(100, Math.round((todayDoneCount / todayTotalTarget) * 100)) : 0;

  async function submitQuick(event) {
    event.preventDefault();
    const clean = quickTitle.trim();
    if (!clean || quickBusy) return;
    setQuickBusy(true);
    try {
      await onCreate({
        title: clean,
        priority: quickPrio,
        dueAt: quickDue === 'none' ? null : presetDueIso(quickDue),
      });
      setQuickTitle('');
    } finally {
      setQuickBusy(false);
    }
  }

  function renderDockItem(plan) {
    const bucket = classifyPlanBucket(plan, now);
    const isDone = bucket === 'done';
    const isOverdue = bucket === 'overdue';
    const due = formatRelativeDue(plan.dueAt, now, isDone);
    const prog = subtaskProgress(plan);
    const busy = busyIds.has(plan.id);
    const expanded = expandedId === plan.id;
    const linked = (plan.siteIds || []).map(id => siteMap.get(id)).filter(Boolean);

    return (
      <article
        key={plan.id}
        className={`dock-plan-card prio-${plan.priority} ${isOverdue ? 'is-overdue' : ''} ${isDone ? 'is-done' : ''}`}
      >
        <div className="dock-plan-top">
          <button
            type="button"
            className={`plan-check-circle ${isDone ? 'is-checked' : ''}`}
            disabled={busy}
            title={isDone ? '取消完成' : '标记完成'}
            aria-label={isDone ? `重开「${plan.title}」` : `完成「${plan.title}」`}
            onClick={() => onToggle(plan, !isDone)}
          >
            <Check size={12} weight="bold" />
          </button>

          <div className="dock-plan-body">
            <div className="dock-plan-title-line">
              {plan.pinned && !isDone && <PushPin size={12} weight="fill" className="plan-pin-icon" />}
              <button type="button" className="dock-plan-title" onClick={() => onEdit(plan)}>
                {plan.title}
              </button>
            </div>

            <div className="dock-plan-meta">
              {plan.dueAt && (
                <span className={`plan-due-badge tone-${due.tone}`}>
                  {isOverdue && <ClockCountdown size={11} weight="bold" />}
                  {due.label}
                </span>
              )}
              {plan.status === 'doing' && !isDone && (
                <span className="plan-meta-pill is-doing">进行中</span>
              )}
              {plan.recurrence && plan.recurrence !== 'none' && (
                <span className="plan-meta-pill is-recur" title={`周期重复：${recurrenceLabel(plan.recurrence)}`}>
                  <Repeat size={11} />{recurrenceLabel(plan.recurrence)}
                </span>
              )}
              {prog.total > 0 && (
                <button
                  type="button"
                  className="plan-meta-pill is-subtask-btn"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : plan.id)}
                >
                  {expanded ? <CaretDown size={10} /> : <CaretRight size={10} />}
                  {prog.done}/{prog.total}
                </button>
              )}
            </div>

            {linked.length > 0 && (
              <div className="plan-linked-row is-compact">
                {linked.slice(0, 2).map(site => (
                  <button
                    key={site.id}
                    type="button"
                    className="plan-site-chip is-compact"
                    title={`打开关联网站：${site.name}`}
                    onClick={() => onOpenSite(site)}
                  >
                    <SiteIcon site={site} small />
                    <span>{site.name}</span>
                    <ArrowUpRight size={10} />
                  </button>
                ))}
                {linked.length > 2 && <span className="plan-site-more">+{linked.length - 2}</span>}
              </div>
            )}

            <PlanAttachmentStrip
              attachments={plan.attachments}
              compact
              onPreviewImage={setPreviewImage}
            />

            {expanded && prog.total > 0 && (
              <ul className="dock-subtask-list">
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

            {isOverdue && (
              <div className="dock-overdue-actions">
                <button type="button" className="plan-mini-action" disabled={busy} onClick={() => onSnooze(plan, 'today')}>
                  延至今天
                </button>
                <button type="button" className="plan-mini-action" disabled={busy} onClick={() => onSnooze(plan, 'tomorrow')}>
                  明天
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="icon-button dock-edit-btn"
            title="编辑详情"
            aria-label={`编辑「${plan.title}」`}
            onClick={() => onEdit(plan)}
          >
            <PencilSimple size={14} />
          </button>
        </div>
      </article>
    );
  }

  if (!visible) return null;

  if (!open) {
    const hasOverdue = summary.overdue > 0;
    const badgeCount = hasOverdue ? summary.overdue : summary.active;
    return (
      <button
        type="button"
        className={`plan-drawer-handle is-closed ${hasOverdue ? 'has-overdue' : ''}`}
        title={hasOverdue ? `展开随行计划（有 ${summary.overdue} 项已过期，Alt+P）` : `展开随行计划（${summary.active} 项待办，Alt+P）`}
        aria-label="展开随行计划抽屉"
        aria-expanded={false}
        onClick={onToggleOpen}
      >
        <span className="plan-handle-grip" aria-hidden="true" />
        <CaretLeft size={12} weight="bold" className="plan-handle-chevron" />
        <CalendarCheck size={16} weight={hasOverdue ? 'fill' : 'duotone'} className="plan-handle-icon" />
        <span className="plan-handle-label">计划</span>
        {badgeCount > 0 && (
          <span className={`plan-handle-badge ${hasOverdue ? 'is-danger' : ''}`}>
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>
    );
  }

  const listToRender =
    tab === 'focus'
      ? focusList
      : tab === 'active'
        ? activeList.filter(p => classifyPlanBucket(p, now) !== 'overdue')
        : doneList.slice(0, 30);

  return (
    <>
      {overlay && <button type="button" className="plan-dock-backdrop" aria-label="收起计划边栏" onClick={onClose} />}
      <aside className={`plan-dock ${overlay ? 'is-overlay' : 'is-pinned'}`} aria-label="随行计划边栏">
        <button
          type="button"
          className={`plan-drawer-handle is-attached ${summary.overdue > 0 ? 'has-overdue' : ''}`}
          title="收起随行计划（Alt+P）"
          aria-label="收起随行计划抽屉"
          aria-expanded={true}
          onClick={onClose}
        >
          <span className="plan-handle-grip" aria-hidden="true" />
          <CaretRight size={13} weight="bold" className="plan-handle-chevron" />
        </button>
        <header className="plan-dock-header">
          <div className="plan-dock-title-group">
            <CalendarCheck size={18} weight="duotone" className="plan-dock-icon" />
            <h2>随行计划</h2>
            {summary.overdue > 0 ? (
              <button
                type="button"
                className="plan-dock-pill is-danger is-clickable"
                title="打开过期计划汇总处理"
                onClick={() => onOpenOverdueModal?.()}
              >
                {summary.overdue} 逾期
              </button>
            ) : summary.today > 0 ? (
              <span className="plan-dock-pill is-warm">{summary.today} 今日</span>
            ) : (
              <span className="plan-dock-pill">{summary.active} 待办</span>
            )}
          </div>
          <div className="plan-dock-header-actions">
            <button type="button" className="icon-button" title="进入完整计划中心" aria-label="进入完整计划中心" onClick={onOpenFull}>
              <ArrowRight size={16} />
            </button>
            <button type="button" className="icon-button" title="收起计划边栏" aria-label="收起计划边栏" onClick={onClose}>
              {overlay ? <X size={16} /> : <SidebarSimple size={16} />}
            </button>
          </div>
        </header>

        <form className="dock-quick-add" onSubmit={submitQuick}>
          <div className="dock-quick-input-wrap">
            <Plus size={15} weight="bold" />
            <input
              type="text"
              maxLength={160}
              placeholder="快速添加计划，回车保存…"
              value={quickTitle}
              onChange={e => setQuickTitle(e.target.value)}
              disabled={quickBusy}
            />
            {quickTitle.trim() && (
              <button type="submit" className="dock-quick-submit" disabled={quickBusy}>
                添加
              </button>
            )}
          </div>
          <div className="dock-quick-options">
            <button type="button" className={quickDue === 'today' ? 'is-active' : ''} onClick={() => setQuickDue('today')}>今天</button>
            <button type="button" className={quickDue === 'tomorrow' ? 'is-active' : ''} onClick={() => setQuickDue('tomorrow')}>明天</button>
            <button type="button" className={quickDue === 'none' ? 'is-active' : ''} onClick={() => setQuickDue('none')}>无期限</button>
            <span className="dock-opt-sep" />
            <button
              type="button"
              className={`prio-toggle ${quickPrio === 'high' ? 'is-high' : ''}`}
              title="切换高优先级"
              onClick={() => setQuickPrio(p => (p === 'high' ? 'medium' : 'high'))}
            >
              {quickPrio === 'high' ? '高优先' : '常规'}
            </button>
          </div>
        </form>

        <div className="dock-tabs" role="tablist" aria-label="计划筛选">
          <button type="button" role="tab" aria-selected={tab === 'focus'} className={tab === 'focus' ? 'is-active' : ''} onClick={() => setTab('focus')}>
            聚焦
            {(summary.overdue + summary.today) > 0 && <small>{summary.overdue + summary.today}</small>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'active'} className={tab === 'active' ? 'is-active' : ''} onClick={() => setTab('active')}>
            全部待办
            {summary.active > 0 && <small>{summary.active}</small>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'done'} className={tab === 'done' ? 'is-active' : ''} onClick={() => setTab('done')}>
            已完成
            {summary.done > 0 && <small>{summary.done}</small>}
          </button>
        </div>

        <div className="plan-dock-scroll">
          {tab !== 'done' && overdueList.length > 0 && (
            <section className="dock-section is-overdue-section">
              <div className="dock-section-head">
                <span className="dock-section-label is-danger">
                  <WarningCircle size={13} weight="fill" />已过期 ({overdueList.length})
                </span>
                <button
                  type="button"
                  className="dock-section-action"
                  onClick={() => onSnoozeAllOverdue('today')}
                >
                  <CalendarPlus size={12} />全部顺延今天
                </button>
              </div>
              <div className="dock-plan-list">{overdueList.map(renderDockItem)}</div>
            </section>
          )}

          {listToRender.length > 0 ? (
            <section className="dock-section">
              {tab !== 'done' && overdueList.length > 0 && (
                <div className="dock-section-head">
                  <span className="dock-section-label">
                    {tab === 'focus' ? '今日与重点' : '其余待办'} ({listToRender.length})
                  </span>
                </div>
              )}
              <div className="dock-plan-list">{listToRender.map(renderDockItem)}</div>
            </section>
          ) : (
            (tab === 'done' || overdueList.length === 0) && (
              <div className="dock-empty">
                <Sparkle size={22} weight="duotone" />
                <strong>
                  {tab === 'done' ? '还没有已完成的计划' : tab === 'focus' ? '今日暂无紧迫计划' : '当前没有待办计划'}
                </strong>
                <p>
                  {tab === 'focus' && summary.active > 0
                    ? `其余 ${summary.active} 项计划在「全部待办」中，节奏很棒！`
                    : '在上方输入一句话，马上记下你的下一项计划。'}
                </p>
              </div>
            )
          )}
        </div>

        <footer className="plan-dock-footer">
          <div className="dock-progress-row">
            <span>今日推进</span>
            <strong>{todayDoneCount} / {todayTotalTarget || 0}</strong>
          </div>
          <div className="dock-progress-bar" aria-hidden="true">
            <i style={{ width: `${todayPct}%` }} />
          </div>
          <button type="button" className="dock-full-link" onClick={onOpenFull}>
            <span>打开完整计划中心（看板与周期管理）</span>
            <ArrowRight size={14} />
          </button>
        </footer>
      </aside>
      <PlanImageLightbox image={previewImage} onClose={() => setPreviewImage(null)} />
    </>
  );
}
