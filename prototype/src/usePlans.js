import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import {
  classifyPlanBucket,
  computeLocalNextDueIso,
  computeOverdueFingerprint,
  computePlanSummary,
  createDemoPlans,
  localDateKey,
  planDockStorageKey,
  planOverdueAckStorageKey,
  presetDueIso,
} from './plans-model.js';

function readDockPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch { /* ignore storage errors */ }
  return fallback;
}

function readAckState(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* ignore storage errors */ }
  return null;
}

/**
 * 计划管理核心状态：
 * - 严格按当前登录账号（user.id）隔离内存数据与本地偏好；
 * - 每 60 秒推进一次时钟基准，实时感知计划到期与过期；
 * - 首次进入存在未处理过期计划时自动弹出轻量汇总弹窗（按账号 + 日期 + 过期指纹防重复轰炸）。
 */
export function usePlans({ user, demo = false, viewportWidth = 1440, syncRevision = '', notify = () => {} }) {
  const userId = user?.id ?? (demo ? 'demo' : 'anon');
  const dockKey = useMemo(() => planDockStorageKey(location.origin, userId, demo), [userId, demo]);
  const ackKey = useMemo(() => planOverdueAckStorageKey(location.origin, userId, demo), [userId, demo]);

  const [plans, setPlans] = useState(() => (demo ? createDemoPlans() : []));
  const [loading, setLoading] = useState(!demo);
  const [loadedOnce, setLoadedOnce] = useState(demo);
  const [error, setError] = useState('');
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [now, setNow] = useState(() => Date.now());
  const [dockOpen, setDockOpenState] = useState(() => readDockPref(dockKey, viewportWidth >= 1280));
  const [overdueModalOpen, setOverdueModalOpen] = useState(false);

  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const shownFingerprintRef = useRef('');
  const lastRevisionRef = useRef('');

  // 每分钟更新一次时间基准，保证页内实时过期提示
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  // 账号切换时彻底重置计划状态与本地偏好，绝不串号
  useEffect(() => {
    setDockOpenState(readDockPref(dockKey, viewportWidth >= 1280));
    shownFingerprintRef.current = '';
    setOverdueModalOpen(false);
  }, [dockKey]);

  const setDockOpen = useCallback(
    next => {
      setDockOpenState(prev => {
        const value = typeof next === 'function' ? next(prev) : Boolean(next);
        try { localStorage.setItem(dockKey, value ? '1' : '0'); } catch { /* ignore */ }
        return value;
      });
    },
    [dockKey],
  );

  const toggleDock = useCallback(() => setDockOpen(v => !v), [setDockOpen]);

  const refresh = useCallback(
    async ({ background = false } = {}) => {
      if (demo) return;
      if (!background) { setLoading(true); setError(''); }
      try {
        const res = await api.request('/api/plans');
        setPlans(Array.isArray(res.plans) ? res.plans : []);
        setLoadedOnce(true);
      } catch (failure) {
        if (!background) setError(failure.message || '加载计划失败');
      } finally {
        if (!background) setLoading(false);
      }
    },
    [demo],
  );

  useEffect(() => {
    if (demo) {
      setPlans(createDemoPlans());
      setLoading(false);
      setLoadedOnce(true);
      return;
    }
    setPlans([]);
    setLoadedOnce(false);
    void refresh();
  }, [demo, userId, refresh]);

  // 与主工作台 revision 联动，后台多标签页同步计划变更
  useEffect(() => {
    if (demo || !syncRevision) return;
    if (lastRevisionRef.current && lastRevisionRef.current !== syncRevision) {
      void refresh({ background: true });
    }
    lastRevisionRef.current = syncRevision;
  }, [demo, syncRevision, refresh]);

  const summary = useMemo(() => computePlanSummary(plans, now), [plans, now]);
  const overduePlans = useMemo(
    () => plans.filter(plan => classifyPlanBucket(plan, now) === 'overdue'),
    [plans, now],
  );

  // 首次加载完成或有新计划刚过期时，检查当前账号今日是否已确认过该批过期计划
  useEffect(() => {
    if (!loadedOnce) return;
    if (overduePlans.length === 0) {
      setOverdueModalOpen(false);
      return;
    }
    const todayKey = localDateKey(now);
    const fingerprint = computeOverdueFingerprint(overduePlans);
    if (shownFingerprintRef.current === fingerprint) return;
    const ack = readAckState(ackKey);
    if (ack && ack.date === todayKey && ack.fingerprint === fingerprint) {
      shownFingerprintRef.current = fingerprint;
      return;
    }
    shownFingerprintRef.current = fingerprint;
    setOverdueModalOpen(true);
  }, [loadedOnce, overduePlans, now, ackKey]);

  const dismissOverdueToday = useCallback(() => {
    const fingerprint = computeOverdueFingerprint(overduePlans);
    const payload = { date: localDateKey(Date.now()), fingerprint };
    try { localStorage.setItem(ackKey, JSON.stringify(payload)); } catch { /* ignore */ }
    shownFingerprintRef.current = fingerprint;
    setOverdueModalOpen(false);
  }, [ackKey, overduePlans]);

  const closeOverdueModal = useCallback(() => {
    setOverdueModalOpen(false);
  }, []);

  const markBusy = useCallback((id, busy) => {
    setBusyIds(prev => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const createPlan = useCallback(
    async payload => {
      if (demo) {
        const nowIso = new Date().toISOString();
        const created = {
          id: `demo-plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: String(payload.title || '').trim(),
          description: String(payload.description || '').trim(),
          status: payload.status || 'todo',
          priority: payload.priority || 'medium',
          dueAt: payload.dueAt || null,
          recurrence: payload.recurrence || 'none',
          tags: Array.isArray(payload.tags) ? payload.tags : [],
          subtasks: Array.isArray(payload.subtasks) ? payload.subtasks : [],
          siteIds: Array.isArray(payload.siteIds) ? payload.siteIds : [],
          attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
          pinned: Boolean(payload.pinned),
          completedAt: payload.status === 'done' ? nowIso : null,
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        setPlans(prev => [created, ...prev]);
        notifyRef.current('已添加计划（演示模式）');
        return created;
      }
      const res = await api.request('/api/plans', { method: 'POST', body: payload });
      const created = res.plan;
      setPlans(prev => [created, ...prev.filter(p => p.id !== created.id)]);
      notifyRef.current(`已添加计划「${created.title}」`);
      return created;
    },
    [demo],
  );

  const updatePlan = useCallback(
    async (id, patch, successMsg = '计划已更新') => {
      markBusy(id, true);
      try {
        if (demo) {
          let updated = null;
          setPlans(prev =>
            prev.map(p => {
              if (p.id !== id) return p;
              const nextStatus = patch.status ?? p.status;
              updated = {
                ...p,
                ...patch,
                completedAt:
                  nextStatus === 'done'
                    ? p.completedAt || new Date().toISOString()
                    : null,
                updatedAt: new Date().toISOString(),
              };
              return updated;
            }),
          );
          if (successMsg) notifyRef.current(successMsg);
          return updated;
        }
        const res = await api.request(`/api/plans/${id}`, { method: 'PATCH', body: patch });
        const updated = res.plan;
        setPlans(prev => prev.map(p => (p.id === id ? updated : p)));
        if (successMsg) notifyRef.current(successMsg);
        return updated;
      } finally {
        markBusy(id, false);
      }
    },
    [demo, markBusy],
  );

  const deletePlan = useCallback(
    async id => {
      markBusy(id, true);
      try {
        if (!demo) {
          await api.request(`/api/plans/${id}`, { method: 'DELETE', body: {} });
        }
        setPlans(prev => prev.filter(p => p.id !== id));
        notifyRef.current('计划已删除');
        return true;
      } finally {
        markBusy(id, false);
      }
    },
    [demo, markBusy],
  );

  const togglePlan = useCallback(
    async (plan, targetDone) => {
      const done = typeof targetDone === 'boolean' ? targetDone : plan.status !== 'done';
      markBusy(plan.id, true);
      try {
        if (demo) {
          const nowIso = new Date().toISOString();
          let nextPlan = null;
          if (done && plan.recurrence && plan.recurrence !== 'none') {
            const nextDue = computeLocalNextDueIso(plan.dueAt, plan.recurrence, Date.now());
            nextPlan = {
              ...plan,
              id: `demo-plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              status: 'todo',
              dueAt: nextDue,
              completedAt: null,
              subtasks: (plan.subtasks || []).map(st => ({ ...st, done: false })),
              createdAt: nowIso,
              updatedAt: nowIso,
            };
          }
          setPlans(prev => {
            const mapped = prev.map(p =>
              p.id === plan.id
                ? { ...p, status: done ? 'done' : 'todo', completedAt: done ? nowIso : null, updatedAt: nowIso }
                : p,
            );
            return nextPlan ? [nextPlan, ...mapped] : mapped;
          });
          if (done && nextPlan) {
            const nd = nextPlan.dueAt ? new Date(nextPlan.dueAt) : null;
            const dateStr = nd ? `${nd.getMonth() + 1}月${nd.getDate()}日` : '下一周期';
            notifyRef.current(`已完成「${plan.title}」，已自动生成下期计划（${dateStr}）`);
          } else {
            notifyRef.current(done ? `已完成「${plan.title}」` : `已重新开启「${plan.title}」`);
          }
          return { done, nextPlan };
        }

        const res = await api.request(`/api/plans/${plan.id}/toggle`, { method: 'POST', body: { done } });
        const updated = res.plan;
        const nextPlan = res.nextPlan || null;
        setPlans(prev => {
          const mapped = prev.map(p => (p.id === updated.id ? updated : p));
          return nextPlan ? [nextPlan, ...mapped.filter(p => p.id !== nextPlan.id)] : mapped;
        });
        if (done && nextPlan) {
          const nd = nextPlan.dueAt ? new Date(nextPlan.dueAt) : null;
          const dateStr = nd ? `${nd.getMonth() + 1}月${nd.getDate()}日` : '下一周期';
          notifyRef.current(`已完成「${updated.title}」，已自动生成下期计划（${dateStr}）`);
        } else {
          notifyRef.current(done ? `已完成「${updated.title}」` : `已重新开启「${updated.title}」`);
        }
        return { plan: updated, nextPlan };
      } catch (failure) {
        notifyRef.current(failure.message || '操作失败，请重试');
        return null;
      } finally {
        markBusy(plan.id, false);
      }
    },
    [demo, markBusy],
  );

  const toggleSubtask = useCallback(
    async (plan, subtaskId) => {
      const nextSubtasks = (plan.subtasks || []).map(st =>
        st.id === subtaskId ? { ...st, done: !st.done } : st,
      );
      return updatePlan(plan.id, { subtasks: nextSubtasks }, '');
    },
    [updatePlan],
  );

  const snoozePlan = useCallback(
    async (plan, presetOrIso) => {
      const isPreset = ['today', 'tomorrow', 'this_week', 'next_week'].includes(presetOrIso);
      const dueAt = isPreset ? presetDueIso(presetOrIso) : presetOrIso;
      if (!dueAt) return null;
      markBusy(plan.id, true);
      try {
        const label =
          presetOrIso === 'today'
            ? '今天'
            : presetOrIso === 'tomorrow'
              ? '明天'
              : presetOrIso === 'next_week'
                ? '下周'
                : '新的截止时间';
        if (demo) {
          setPlans(prev =>
            prev.map(p => (p.id === plan.id ? { ...p, dueAt, updatedAt: new Date().toISOString() } : p)),
          );
          notifyRef.current(`已将「${plan.title}」顺延至${label}`);
          return true;
        }
        const res = await api.request(`/api/plans/${plan.id}/snooze`, {
          method: 'POST',
          body: { dueAt },
        });
        const updated = res.plan;
        setPlans(prev => prev.map(p => (p.id === updated.id ? updated : p)));
        notifyRef.current(`已将「${updated.title}」顺延至${label}`);
        return updated;
      } catch (failure) {
        notifyRef.current(failure.message || '顺延失败');
        return null;
      } finally {
        markBusy(plan.id, false);
      }
    },
    [demo, markBusy],
  );

  const snoozeAllOverdue = useCallback(
    async (preset = 'today') => {
      const dueAt = presetDueIso(preset);
      if (!dueAt) return false;
      const label = preset === 'tomorrow' ? '明天' : '今天';
      if (demo) {
        const currentNow = Date.now();
        setPlans(prev =>
          prev.map(p =>
            classifyPlanBucket(p, currentNow) === 'overdue'
              ? { ...p, dueAt, updatedAt: new Date().toISOString() }
              : p,
          ),
        );
        notifyRef.current(`已将全部过期计划顺延至${label}`);
        setOverdueModalOpen(false);
        return true;
      }
      const res = await api.request('/api/plans/snooze-overdue', { method: 'POST', body: { dueAt } });
      const byId = new Map((res.plans || []).map(p => [p.id, p]));
      setPlans(prev => prev.map(p => byId.get(p.id) || p));
      notifyRef.current(`已将 ${res.updatedCount || 0} 项过期计划顺延至${label}`);
      setOverdueModalOpen(false);
      return true;
    },
    [demo],
  );

  return {
    plans,
    summary,
    overduePlans,
    loading,
    error,
    now,
    busyIds,
    dockOpen,
    setDockOpen,
    toggleDock,
    overdueModalOpen,
    openOverdueModal: () => setOverdueModalOpen(true),
    closeOverdueModal,
    dismissOverdueToday,
    refresh,
    createPlan,
    updatePlan,
    deletePlan,
    togglePlan,
    toggleSubtask,
    snoozePlan,
    snoozeAllOverdue,
  };
}
