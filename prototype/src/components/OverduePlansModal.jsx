import { useMemo, useState } from 'react';
import {
  ArrowRight, ArrowUpRight, CalendarPlus, Check, ClockCountdown, PencilSimple, Repeat, WarningCircle,
} from '@phosphor-icons/react';
import { Dialog } from './Dialog.jsx';
import { SiteIcon } from './SiteIcon.jsx';
import { formatRelativeDue, recurrenceLabel, sortPlans } from '../plans-model.js';

export function OverduePlansModal({
  plans = [],
  sites = [],
  user,
  demo = false,
  now,
  busyIds = new Set(),
  onToggle,
  onSnooze,
  onSnoozeAll,
  onEdit,
  onOpenSite,
  onGoPlans,
  onDismissToday,
  onClose,
}) {
  const [batchBusy, setBatchBusy] = useState(false);
  const siteMap = useMemo(() => new Map(sites.map(s => [s.id, s])), [sites]);
  const sorted = useMemo(() => sortPlans(plans, now), [plans, now]);

  async function handleSnoozeAll(preset) {
    setBatchBusy(true);
    try {
      await onSnoozeAll(preset);
    } finally {
      setBatchBusy(false);
    }
  }

  return (
    <Dialog title="过期计划提醒" onClose={onClose} wide>
      <div className="overdue-modal-body">
        <div className="overdue-modal-banner">
          <div className="overdue-banner-icon">
            <WarningCircle size={24} weight="fill" />
          </div>
          <div className="overdue-banner-copy">
            <strong>当前账号有 {sorted.length} 项计划已超过截止时间</strong>
            <p>
              {demo ? '演示账号' : `${user?.name || user?.email || '当前账号'}`}
              {' · '}你可以直接在此勾选完成、一键顺延到今天或明天，或进入计划中心统一整理。
            </p>
          </div>
        </div>

        <div className="overdue-modal-list">
          {sorted.map(plan => {
            const due = formatRelativeDue(plan.dueAt, now, false);
            const busy = busyIds.has(plan.id) || batchBusy;
            const linked = (plan.siteIds || []).map(id => siteMap.get(id)).filter(Boolean);
            return (
              <div key={plan.id} className={`overdue-item prio-${plan.priority}`}>
                <button
                  type="button"
                  className="plan-check-circle"
                  disabled={busy}
                  title="标记为已完成"
                  aria-label={`标记「${plan.title}」已完成`}
                  onClick={() => onToggle(plan, true)}
                >
                  <Check size={13} weight="bold" />
                </button>
                <div className="overdue-item-main">
                  <div className="overdue-item-title-row">
                    <strong>{plan.title}</strong>
                    <span className="plan-due-badge tone-danger">
                      <ClockCountdown size={12} weight="bold" />
                      {due.label}
                    </span>
                    {plan.recurrence && plan.recurrence !== 'none' && (
                      <span className="plan-meta-pill is-recur">
                        <Repeat size={11} />{recurrenceLabel(plan.recurrence)}
                      </span>
                    )}
                  </div>
                  {plan.description && <p className="overdue-item-desc">{plan.description}</p>}
                  {linked.length > 0 && (
                    <div className="plan-linked-row">
                      {linked.map(site => (
                        <button
                          key={site.id}
                          type="button"
                          className="plan-site-chip"
                          title={`打开关联网站：${site.name}`}
                          onClick={() => onOpenSite(site)}
                        >
                          <SiteIcon site={site} small />
                          <span>{site.name}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="overdue-item-actions">
                  <button
                    type="button"
                    className="plan-mini-action"
                    disabled={busy}
                    onClick={() => onSnooze(plan, 'today')}
                  >
                    延至今天
                  </button>
                  <button
                    type="button"
                    className="plan-mini-action"
                    disabled={busy}
                    onClick={() => onSnooze(plan, 'tomorrow')}
                  >
                    明天
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={busy}
                    title="编辑计划"
                    aria-label={`编辑「${plan.title}」`}
                    onClick={() => { onClose(); onEdit(plan); }}
                  >
                    <PencilSimple size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <footer className="dialog-actions overdue-modal-footer">
        <button type="button" className="text-button" disabled={batchBusy} onClick={onDismissToday}>
          今日不再提醒这批计划
        </button>
        <div className="overdue-footer-right">
          <button type="button" className="secondary-button" disabled={batchBusy} onClick={() => handleSnoozeAll('today')}>
            <CalendarPlus size={15} />全部顺延至今天
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={batchBusy}
            onClick={() => { onClose(); onGoPlans(); }}
          >
            前往计划中心<ArrowRight size={15} />
          </button>
        </div>
      </footer>
    </Dialog>
  );
}
