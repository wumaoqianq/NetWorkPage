/** 站内计划管理纯逻辑：时间分组、逾期计算、周期演示数据、按账号隔离的本地键。 */

export const PLAN_STATUSES = [
  { id: 'todo', label: '待办' },
  { id: 'doing', label: '进行中' },
  { id: 'done', label: '已完成' },
];

export const PLAN_PRIORITIES = [
  { id: 'high', label: '高优先', short: '高' },
  { id: 'medium', label: '中优先', short: '中' },
  { id: 'low', label: '低优先', short: '低' },
];

export const PLAN_RECURRENCES = [
  { id: 'none', label: '不重复', short: '' },
  { id: 'daily', label: '每天', short: '每日' },
  { id: 'weekdays', label: '工作日', short: '工作日' },
  { id: 'weekly', label: '每周', short: '每周' },
  { id: 'monthly', label: '每月', short: '每月' },
];

export const PRIORITY_RANK = { high: 3, medium: 2, low: 1 };

export function localDateKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function endOfDayIso(offsetDays = 0, baseTs = Date.now()) {
  const d = new Date(baseTs);
  d.setDate(d.getDate() + offsetDays);
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
}

export function endOfWeekIso(baseTs = Date.now()) {
  const d = new Date(baseTs);
  const day = d.getDay(); // 0 = Sun
  const diff = day === 0 ? 0 : 7 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
}

export function presetDueIso(preset, baseTs = Date.now()) {
  if (preset === 'today') {
    const end = new Date(baseTs);
    end.setHours(23, 59, 0, 0);
    if (end.getTime() <= baseTs) {
      end.setDate(end.getDate() + 1);
    }
    return end.toISOString();
  }
  if (preset === 'tomorrow') return endOfDayIso(1, baseTs);
  if (preset === 'this_week') return endOfWeekIso(baseTs);
  if (preset === 'next_week') return endOfDayIso(7, baseTs);
  return null;
}

export function toDatetimeLocalValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function classifyPlanBucket(plan, now = Date.now()) {
  if (!plan) return 'nodue';
  if (plan.status === 'done') return 'done';
  if (!plan.dueAt) return 'nodue';
  const due = new Date(plan.dueAt).getTime();
  if (Number.isNaN(due)) return 'nodue';
  if (due < now) return 'overdue';
  const nowDate = new Date(now);
  const dueDate = new Date(due);
  if (
    dueDate.getFullYear() === nowDate.getFullYear() &&
    dueDate.getMonth() === nowDate.getMonth() &&
    dueDate.getDate() === nowDate.getDate()
  ) {
    return 'today';
  }
  const end7 = new Date(now);
  end7.setDate(end7.getDate() + 7);
  end7.setHours(23, 59, 59, 999);
  if (due <= end7.getTime()) return 'upcoming';
  return 'later';
}

export function formatShortTime(d) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return (hh === '23' && mm === '59') ? '' : `${hh}:${mm}`;
}

export function formatRelativeDue(iso, now = Date.now(), isDone = false) {
  if (!iso) return { label: '无截止时间', tone: 'muted', overdue: false };
  const due = new Date(iso);
  const ts = due.getTime();
  if (Number.isNaN(ts)) return { label: '', tone: 'muted', overdue: false };

  const timePart = formatShortTime(due);
  const monthDay = `${due.getMonth() + 1}月${due.getDate()}日`;

  if (isDone) {
    return { label: timePart ? `${monthDay} ${timePart}` : monthDay, tone: 'muted', overdue: false };
  }

  const diffMs = ts - now;
  if (diffMs < 0) {
    const absMins = Math.max(1, Math.floor(Math.abs(diffMs) / 60000));
    if (absMins < 60) return { label: `已逾期 ${absMins} 分钟`, tone: 'danger', overdue: true };
    const absHours = Math.floor(absMins / 60);
    if (absHours < 24) return { label: `已逾期 ${absHours} 小时`, tone: 'danger', overdue: true };
    const absDays = Math.floor(absHours / 24);
    return { label: `已逾期 ${absDays} 天`, tone: 'danger', overdue: true };
  }

  const nowDate = new Date(now);
  const sameDay =
    due.getFullYear() === nowDate.getFullYear() &&
    due.getMonth() === nowDate.getMonth() &&
    due.getDate() === nowDate.getDate();

  if (sameDay) {
    const minsLeft = Math.max(1, Math.ceil(diffMs / 60000));
    if (minsLeft <= 180) {
      const h = Math.floor(minsLeft / 60);
      const m = minsLeft % 60;
      const leftText = h > 0 ? (m > 0 ? `剩 ${h} 小时 ${m} 分` : `剩 ${h} 小时`) : `剩 ${m} 分钟`;
      return { label: `今天 · ${leftText}`, tone: 'warm', overdue: false };
    }
    return { label: timePart ? `今天 ${timePart}` : '今天截止', tone: 'warm', overdue: false };
  }

  const tomorrow = new Date(nowDate);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (
    due.getFullYear() === tomorrow.getFullYear() &&
    due.getMonth() === tomorrow.getMonth() &&
    due.getDate() === tomorrow.getDate()
  ) {
    return { label: timePart ? `明天 ${timePart}` : '明天', tone: 'info', overdue: false };
  }

  const daysAhead = Math.ceil(diffMs / 86400000);
  if (daysAhead <= 7) {
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return {
      label: timePart ? `${weekdays[due.getDay()]} ${timePart}` : `${monthDay} ${weekdays[due.getDay()]}`,
      tone: 'info',
      overdue: false,
    };
  }

  const sameYear = due.getFullYear() === nowDate.getFullYear();
  const base = sameYear ? monthDay : `${due.getFullYear()}年${monthDay}`;
  return { label: timePart ? `${base} ${timePart}` : base, tone: 'muted', overdue: false };
}

export function subtaskProgress(plan) {
  const list = Array.isArray(plan?.subtasks) ? plan.subtasks : [];
  const total = list.length;
  const done = list.filter(item => item && item.done).length;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

export function recurrenceLabel(code) {
  const found = PLAN_RECURRENCES.find(item => item.id === code);
  return found ? found.label : '不重复';
}

export function computePlanSummary(plans, now = Date.now()) {
  const out = { total: plans.length, active: 0, overdue: 0, today: 0, doing: 0, upcoming: 0, done: 0 };
  for (const plan of plans) {
    const bucket = classifyPlanBucket(plan, now);
    if (bucket === 'done') {
      out.done += 1;
    } else {
      out.active += 1;
      if (plan.status === 'doing') out.doing += 1;
      if (bucket === 'overdue') out.overdue += 1;
      else if (bucket === 'today') out.today += 1;
      else if (bucket === 'upcoming') out.upcoming += 1;
    }
  }
  return out;
}

export function sortPlans(plans, now = Date.now()) {
  const bucketRank = { overdue: 0, today: 1, upcoming: 2, later: 3, nodue: 4, done: 5 };
  return [...plans].sort((a, b) => {
    const ba = classifyPlanBucket(a, now);
    const bb = classifyPlanBucket(b, now);
    if (bucketRank[ba] !== bucketRank[bb]) return bucketRank[ba] - bucketRank[bb];
    if (ba === 'done') {
      const ca = a.completedAt ? new Date(a.completedAt).getTime() : 0;
      const cb = b.completedAt ? new Date(b.completedAt).getTime() : 0;
      return cb - ca;
    }
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const da = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (ba === 'overdue' && da !== db) return da - db;
    const pa = PRIORITY_RANK[a.priority] || 2;
    const pb = PRIORITY_RANK[b.priority] || 2;
    if (pa !== pb) return pb - pa;
    if (da !== db) return da - db;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export function filterPlans(plans, { filter = 'active', query = '', priority = 'all', recurrence = 'all', tag = '' } = {}, now = Date.now()) {
  const q = String(query || '').trim().toLowerCase();
  return sortPlans(
    plans.filter(plan => {
      const bucket = classifyPlanBucket(plan, now);
      if (filter === 'active' && bucket === 'done') return false;
      if (filter === 'overdue' && bucket !== 'overdue') return false;
      if (filter === 'today' && bucket !== 'today' && bucket !== 'overdue') return false;
      if (filter === 'doing' && plan.status !== 'doing') return false;
      if (filter === 'upcoming' && !['today', 'upcoming'].includes(bucket)) return false;
      if (filter === 'done' && bucket !== 'done') return false;
      if (priority !== 'all' && plan.priority !== priority) return false;
      if (recurrence === 'recurring' && (!plan.recurrence || plan.recurrence === 'none')) return false;
      if (recurrence !== 'all' && recurrence !== 'recurring' && plan.recurrence !== recurrence) return false;
      if (tag && !(plan.tags || []).includes(tag)) return false;
      if (q) {
        const hay = [
          plan.title,
          plan.description,
          ...(plan.tags || []),
          ...(plan.subtasks || []).map(s => s.title),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }),
    now,
  );
}

export function groupPlans(plans, now = Date.now()) {
  const buckets = {
    overdue: [],
    today: [],
    upcoming: [],
    later: [],
    done: [],
  };
  for (const plan of sortPlans(plans, now)) {
    const b = classifyPlanBucket(plan, now);
    if (b === 'nodue' || b === 'later') buckets.later.push(plan);
    else if (buckets[b]) buckets[b].push(plan);
  }
  return [
    { key: 'overdue', title: '已过期 · 需优先处理', tone: 'danger', items: buckets.overdue },
    { key: 'today', title: '今日到期', tone: 'warm', items: buckets.today },
    { key: 'upcoming', title: '未来 7 天', tone: 'info', items: buckets.upcoming },
    { key: 'later', title: '更晚与无期限', tone: 'muted', items: buckets.later },
    { key: 'done', title: '已完成', tone: 'success', items: buckets.done },
  ];
}

export function planDockStorageKey(origin, userId, demo = false) {
  return `workspace-plan-dock-v1:${origin || 'local'}:${demo ? 'demo' : `u:${userId ?? 'anon'}`}`;
}

export function planOverdueAckStorageKey(origin, userId, demo = false) {
  return `workspace-plan-overdue-ack-v1:${origin || 'local'}:${demo ? 'demo' : `u:${userId ?? 'anon'}`}`;
}

export function computeOverdueFingerprint(overduePlans) {
  return overduePlans
    .map(p => `${p.id}:${p.dueAt || ''}`)
    .sort()
    .join('|');
}

export function computeLocalNextDueIso(dueAt, recurrence, nowTs = Date.now()) {
  if (!recurrence || recurrence === 'none') return null;
  const base = dueAt ? new Date(dueAt) : new Date(nowTs);
  if (!dueAt) base.setHours(23, 59, 0, 0);
  const step = d => {
    const next = new Date(d.getTime());
    if (recurrence === 'daily') next.setDate(next.getDate() + 1);
    else if (recurrence === 'weekdays') {
      do { next.setDate(next.getDate() + 1); } while (next.getDay() === 0 || next.getDay() === 6);
    } else if (recurrence === 'weekly') next.setDate(next.getDate() + 7);
    else if (recurrence === 'monthly') {
      const targetMonth = next.getMonth() + 1;
      const day = next.getDate();
      next.setDate(1);
      next.setMonth(targetMonth);
      const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(Math.min(day, maxDay));
    }
    return next;
  };
  let next = step(base);
  let guard = 0;
  while (next.getTime() <= nowTs && guard < 400) {
    next = step(next);
    guard += 1;
  }
  return next.toISOString();
}

export function createDemoPlans(nowTs = Date.now()) {
  const yesterday = new Date(nowTs - 18 * 3600 * 1000).toISOString();
  const todayEvening = endOfDayIso(0, nowTs);
  const inTwoDays = endOfDayIso(2, nowTs);
  const nextWeek = endOfDayIso(6, nowTs);
  const completedEarlier = new Date(nowTs - 4 * 3600 * 1000).toISOString();
  return [
    {
      id: 'demo-plan-overdue',
      title: '续费云服务器并核对 SSL 证书状态',
      description: '登录资源管理后台确认自动续期日志与备份空间余量。',
      status: 'todo',
      priority: 'high',
      dueAt: yesterday,
      recurrence: 'monthly',
      tags: ['运维', '服务器'],
      subtasks: [
        { id: 'st-1', title: '检查证书到期时间', done: true },
        { id: 'st-2', title: '确认夜间备份任务成功', done: false },
      ],
      siteIds: ['resources'],
      pinned: true,
      completedAt: null,
      version: 1,
      createdAt: new Date(nowTs - 5 * 86400000).toISOString(),
      updatedAt: yesterday,
    },
    {
      id: 'demo-plan-today',
      title: '整理本周产品迭代设计图并压缩上传',
      description: '用 Excalidraw 导出最新架构图，再通过 TinyPNG 压缩图片体积。',
      status: 'doing',
      priority: 'high',
      dueAt: todayEvening,
      recurrence: 'none',
      tags: ['设计', '本周重点'],
      subtasks: [
        { id: 'st-3', title: '更新流程图草稿', done: true },
        { id: 'st-4', title: '批量无损压缩 PNG', done: false },
        { id: 'st-5', title: '同步到团队文档', done: false },
      ],
      siteIds: ['excalidraw', 'tinypng'],
      pinned: false,
      completedAt: null,
      version: 1,
      createdAt: new Date(nowTs - 2 * 86400000).toISOString(),
      updatedAt: new Date(nowTs - 3600 * 1000).toISOString(),
    },
    {
      id: 'demo-plan-weekly',
      title: '每周代码仓库 Issue 与依赖安全巡检',
      description: '查看 GitHub 仓库 Dependabot 提醒与未关闭 PR。',
      status: 'todo',
      priority: 'medium',
      dueAt: inTwoDays,
      recurrence: 'weekly',
      tags: ['开发', '例行'],
      subtasks: [],
      siteIds: ['github'],
      pinned: false,
      completedAt: null,
      version: 1,
      createdAt: new Date(nowTs - 3 * 86400000).toISOString(),
      updatedAt: new Date(nowTs - 86400000).toISOString(),
    },
    {
      id: 'demo-plan-later',
      title: '整理 Notion 季度复盘模板',
      description: '把常用工作流和效率链接归档到个人知识库。',
      status: 'todo',
      priority: 'low',
      dueAt: nextWeek,
      recurrence: 'none',
      tags: ['复盘'],
      subtasks: [],
      siteIds: ['notion'],
      pinned: false,
      completedAt: null,
      version: 1,
      createdAt: new Date(nowTs - 4 * 86400000).toISOString(),
      updatedAt: new Date(nowTs - 86400000).toISOString(),
    },
    {
      id: 'demo-plan-done',
      title: '清理浏览器临时书签并同步到工作台',
      description: '保留高频入口，补充用途备注。',
      status: 'done',
      priority: 'medium',
      dueAt: todayEvening,
      recurrence: 'none',
      tags: ['整理'],
      subtasks: [{ id: 'st-6', title: '导入书签并去重', done: true }],
      siteIds: [],
      pinned: false,
      completedAt: completedEarlier,
      version: 1,
      createdAt: new Date(nowTs - 6 * 86400000).toISOString(),
      updatedAt: completedEarlier,
    },
  ];
}
