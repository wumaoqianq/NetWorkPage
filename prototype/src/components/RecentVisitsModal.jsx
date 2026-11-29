import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowSquareOut, ClockCounterClockwise, Fire, Info, Trash } from '@phosphor-icons/react';
import { api } from '../api.js';
import { SiteIcon } from './SiteIcon.jsx';

function formatRelative(iso) {
  if (!iso) return '尚未记录';
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}

function frequencyLabel(stats) {
  const freq = Number(stats?.visitFrequency || 0);
  if (freq >= 8) return { text: '极高频', tone: 'hot' };
  if (freq >= 3) return { text: '常用', tone: 'warm' };
  if (freq > 0) return { text: '近期访问', tone: 'normal' };
  return null;
}

export function RecentVisitsModal({ workspace, demo = false, onOpen, onDetails, onClose }) {
  const [tab, setTab] = useState('recent');
  const [serverVisits, setServerVisits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (demo) return;
    try {
      const data = await api.request('/api/visits');
      setServerVisits(data.visits || []);
    } catch (failure) {
      setError(failure.message);
    }
  }, [demo]);

  useEffect(() => { void load(); }, [load]);

  const activeSites = useMemo(() => workspace.sites.filter(s => !s.deleted && !s.archived), [workspace.sites]);
  const siteMap = useMemo(() => new Map(activeSites.map(s => [s.id, s])), [activeSites]);

  const recentList = useMemo(() => {
    if (!demo && Array.isArray(serverVisits) && serverVisits.length) {
      return serverVisits.map(item => {
        const site = siteMap.get(item.siteId);
        return site ? { site, openedAt: item.openedAt, endpointLabel: item.endpointLabel, stats: item.stats || site.stats } : null;
      }).filter(Boolean);
    }
    const byRecent = [];
    const seen = new Set();
    for (const id of workspace.recent || []) {
      const site = siteMap.get(id);
      if (site && !seen.has(site.id)) {
        seen.add(site.id);
        byRecent.push({ site, openedAt: site.stats?.lastVisitedAt || '', endpointLabel: '默认入口', stats: site.stats });
      }
    }
    const extra = activeSites
      .filter(s => s.stats?.lastVisitedAt && !seen.has(s.id))
      .sort((a, b) => String(b.stats.lastVisitedAt).localeCompare(String(a.stats.lastVisitedAt)))
      .map(site => ({ site, openedAt: site.stats.lastVisitedAt, endpointLabel: '默认入口', stats: site.stats }));
    return [...byRecent, ...extra];
  }, [demo, serverVisits, siteMap, workspace.recent, activeSites]);

  const frequentList = useMemo(() => activeSites
    .filter(s => Number(s.stats?.visitCount || 0) > 0)
    .sort((a, b) => (Number(b.stats?.visitFrequency || 0) - Number(a.stats?.visitFrequency || 0))
      || (Number(b.stats?.visitCount || 0) - Number(a.stats?.visitCount || 0)))
    .slice(0, 30)
    .map(site => ({ site, openedAt: site.stats?.lastVisitedAt || '', endpointLabel: '默认入口', stats: site.stats })),
  [activeSites]);

  const totalVisits = useMemo(() => activeSites.reduce((sum, s) => sum + Number(s.stats?.visitCount || 0), 0), [activeSites]);
  const visitedSiteCount = useMemo(() => activeSites.filter(s => Number(s.stats?.visitCount || 0) > 0).length, [activeSites]);
  const items = tab === 'recent' ? recentList : frequentList;

  async function clearHistory() {
    if (demo) { setConfirmClear(false); return; }
    setBusy(true); setError('');
    try {
      await api.request('/api/visits', { method: 'DELETE' });
      setServerVisits([]);
      setConfirmClear(false);
      await workspace.refresh({ background: true });
      workspace.setToast('已清空最近访问记录（累计访问次数保留）');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <div className="recent-modal">
    <div className="recent-stats-bar">
      <div><small>已访问站点</small><strong>{visitedSiteCount}</strong></div>
      <div><small>累计访问次数</small><strong>{totalVisits}</strong></div>
      <div><small>最近记录</small><strong>{recentList.length} 条</strong></div>
    </div>
    <div className="recent-modal-toolbar">
      <div className="segmented-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'recent'} className={tab === 'recent' ? 'selected' : ''} onClick={() => setTab('recent')}><ClockCounterClockwise size={15} />最近打开</button>
        <button type="button" role="tab" aria-selected={tab === 'frequent'} className={tab === 'frequent' ? 'selected' : ''} onClick={() => setTab('frequent')}><Fire size={15} />高频排行</button>
      </div>
      {!demo && recentList.length > 0 && (confirmClear
        ? <span className="inline-confirm"><button type="button" className="text-button" onClick={() => setConfirmClear(false)}>取消</button><button type="button" className="danger-button small-btn" disabled={busy} onClick={clearHistory}>确认清空</button></span>
        : <button type="button" className="text-button danger-text" onClick={() => setConfirmClear(true)}><Trash size={14} />清空时间线</button>)}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!items.length ? <div className="empty-inline"><p>还没有访问记录。</p><small>在工作台点击任意网站的「打开」按钮后，这里会自动统计访问次数与频率。</small></div>
      : <div className="recent-modal-list">{items.map(({ site, openedAt, stats }) => {
        const badge = frequencyLabel(stats);
        const count = Number(stats?.visitCount || 0);
        return <div className="recent-modal-row" key={site.id}>
          <SiteIcon site={site} small />
          <div className="recent-modal-info">
            <div className="recent-modal-title">
              <strong>{site.name}</strong>
              {site.category && <span className="pill-tag">{site.category}</span>}
              {badge && <span className={`freq-badge ${badge.tone}`}>{badge.text}</span>}
            </div>
            <p className="recent-modal-meta">
              <span>访问 {count} 次</span>
              {Number(stats?.recentVisitCount || 0) > 0 && <span>· 近30天 {stats.recentVisitCount} 次</span>}
              {openedAt && <span title={new Date(openedAt).toLocaleString('zh-CN')}>· {formatRelative(openedAt)}</span>}
            </p>
          </div>
          <div className="recent-modal-actions">
            <button type="button" className="icon-button" title="查看详情" aria-label={`查看${site.name}详情`} onClick={() => { onClose(); onDetails(site); }}><Info size={17} /></button>
            <button type="button" className="secondary-button small-btn" onClick={() => onOpen(site)}><ArrowSquareOut size={15} />打开</button>
          </div>
        </div>;
      })}</div>}
  </div>;
}
