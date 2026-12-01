import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Archive, ArrowClockwise, ArrowCounterClockwise, ArrowUpRight, Camera, CaretRight, Check, Copy, DotsThreeVertical, Eye, ImageSquare, PaperPlaneTilt, PencilSimple, PushPin, Trash } from '@phosphor-icons/react';
import { SiteIcon } from './SiteIcon.jsx';
import { canRefreshSiteIcon, canViewScreenshot, displayAddress, getDefaultEndpoint, getIcon, getPreview, iconJobState, screenshotEntryLabel } from '../model.js';

function scopeTone(scope) {
  if (scope === '局域网') return 'lan';
  if (scope === '本机') return 'local';
  return 'public';
}

export function SiteCard({ site, mode, lazy = true, onDetails, onOpen, onEdit, onPatch, onRemove, onGuide, onRemovePreview, onViewScreenshot, onRefreshIcon, onShareMail }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [iconPending, setIconPending] = useState(false);
  const menu = useRef(null);
  const menuTrigger = useRef(null);
  const card = useRef(null);
  const [tier, setTier] = useState('compact');
  const preview = getPreview(site);
  const icon = getIcon(site);
  const iconJob = iconJobState(site);
  const entry = getDefaultEndpoint(site);
  const hasScreenshot = canViewScreenshot(site);
  const visitCount = Number(site.stats?.visitCount || 0);
  const extraTags = site.tags || [];
  useLayoutEffect(() => {
    const element = card.current;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      setTier(width >= 300 ? 'wide' : width >= 240 ? 'standard' : 'compact');
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const dismiss = event => { if (!menu.current?.contains(event.target)) setMenuOpen(false); };
    const escape = event => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      requestAnimationFrame(() => menuTrigger.current?.focus());
    };
    document.addEventListener('pointerdown', dismiss); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  const act = action => { setMenuOpen(false); action(); };
  async function copyUrl() {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(entry.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopied(false); setCopyError('复制失败，请在详情中手动选择完整地址'); }
  }
  async function refreshIcon() {
    if (!onRefreshIcon || iconPending) return;
    setMenuOpen(false); setIconPending(true);
    try { await onRefreshIcon(site); } finally { setIconPending(false); }
  }
  const summary = site.notes || site.purpose || site.description || '';
  const scopeLabel = entry?.scope || '公网';
  // 公网是默认情况，只在本机 / 局域网等例外时标注，避免每张卡重复同一徽章。
  const showScope = scopeTone(scopeLabel) !== 'public';
  const entryCount = site.endpoints?.length || 0;
  return <article ref={card} data-tier={tier} className={`site-card ${mode === 'list' ? 'list-card' : ''} ${site.pinned ? 'is-pinned' : ''} ${menuOpen ? 'is-menu-open' : ''}`} data-site-id={site.id} data-created-at={site.createdAt || ''}><div className="card-shell">
    <div className="card-main">
      <div className="card-top-row">
        <button type="button" className="card-logo" onClick={() => onDetails(site)} aria-label={`查看${site.name}详情`}><SiteIcon site={site} lazy={lazy} /></button>
        <div className="card-identity">
          <div className="card-heading">
            <button type="button" className="site-title" title={site.name} onClick={() => onDetails(site)}>{site.name}</button>
            {showScope && <span className={`scope-pill scope-${scopeTone(scopeLabel)}`}>{scopeLabel}</span>}
            {iconJob.fetching && <span className="icon-job-flag" role="status">图标获取中</span>}
          </div>
          <div className="site-address">
            <button type="button" onClick={() => onDetails(site)} aria-label={`查看${site.name}完整地址：${entry.url}`}><span className="address-host">{displayAddress(entry.url, 36)}</span></button>
            <button type="button" className="icon-button copy-host-btn" aria-label={copied ? '已复制完整地址' : `复制${site.name}完整地址`} onClick={copyUrl}>{copied ? <Check size={13} weight="bold" /> : <Copy size={13} />}</button>
            {copied && <span className="copy-status">已复制</span>}
          </div>
        </div>
        <div className="card-top-actions">
          {!site.deleted && (
            <button
              type="button"
              className={`icon-button card-pin-btn ${site.pinned ? 'pinned' : ''}`}
              title={site.pinned ? '取消置顶' : '置顶网站'}
              aria-label={site.pinned ? `取消置顶${site.name}` : `置顶${site.name}`}
              aria-pressed={Boolean(site.pinned)}
              onClick={() => onPatch(site.id, { pinned: !site.pinned }, site.pinned ? '已取消置顶' : '已置顶网站')}
            >
              <PushPin size={15} weight={site.pinned ? 'fill' : 'regular'} />
            </button>
          )}
          <div className="card-menu" ref={menu}>
            <button ref={menuTrigger} type="button" className="icon-button menu-trigger" aria-label={`管理${site.name}`} aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen(!menuOpen)}><DotsThreeVertical size={18} weight="bold" /></button>
            {menuOpen && <div className="dropdown-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => act(() => onEdit(site))}><PencilSimple />编辑资料</button>
              {onShareMail && !site.deleted && <button type="button" role="menuitem" onClick={() => act(() => onShareMail(site))}><PaperPlaneTilt />写信分享给好友</button>}
              {onRefreshIcon && canRefreshSiteIcon(site) && <button type="button" role="menuitem" disabled={iconPending} onClick={refreshIcon}><ArrowClockwise />{iconPending ? '正在更新图标…' : icon.present ? '重新获取网站图标' : '更新网站图标'}</button>}
              <button type="button" role="menuitem" onClick={() => act(() => onGuide(site))}><Camera />用扩展更新素材</button>
              {preview.present && <button type="button" role="menuitem" onClick={() => act(() => onRemovePreview(site))}><Trash />移除截图</button>}
              {!site.deleted && <button type="button" role="menuitem" onClick={() => act(() => onPatch(site.id, { pinned: !site.pinned }, site.pinned ? '已取消置顶' : '已置顶网站'))}><PushPin />{site.pinned ? '取消置顶' : '置顶网站'}</button>}
              {!site.deleted && <button type="button" role="menuitem" onClick={() => act(() => onPatch(site.id, { archived: !site.archived }, site.archived ? '已恢复到网站库' : '已归档，可在归档网站中找回'))}>{site.archived ? <ArrowCounterClockwise /> : <Archive />}{site.archived ? '取消归档' : '归档网站'}</button>}
              {site.deleted && <button type="button" role="menuitem" onClick={() => act(() => onPatch(site.id, { deleted: false, archived: false }, '已恢复网站'))}><ArrowCounterClockwise />恢复网站</button>}
              <button type="button" role="menuitem" className="danger-text" onClick={() => act(() => site.deleted ? onRemove(site) : onPatch(site.id, { deleted: true }, '已移入回收站'))}><Trash />{site.deleted ? '永久删除' : '移入回收站'}</button>
            </div>}
          </div>
        </div>
      </div>
      {copyError && <p className="card-copy-error" role="alert">{copyError}</p>}
      {summary
        ? <button type="button" className="site-description" onClick={() => onDetails(site)}>{summary}</button>
        : <button type="button" className="site-description is-placeholder" onClick={() => (site.deleted ? onDetails(site) : onEdit(site))}>补一句用途，下次更容易找回</button>}
    </div>
    <footer className="card-footer">
      <div className="card-footer-meta">
        <span className="category-chip">{site.category || '未分类'}</span>
        {entryCount > 1 && <button type="button" className="entry-shortcut" onClick={() => onDetails(site)} title={`查看全部 ${entryCount} 个访问入口`}>{entryCount} 个入口<CaretRight size={10} weight="bold" /></button>}
        {visitCount > 0 ? <span className="visit-count-chip" title={`累计访问 ${visitCount} 次`}>{visitCount} 次访问</span> : entryCount <= 1 && extraTags.length > 0 && <span className="visit-count-chip">#{extraTags[0]}</span>}
      </div>
      <div className="card-footer-actions">
        <button type="button" className={`screenshot-button ${!hasScreenshot ? 'missing-screenshot' : ''}`} onClick={() => onViewScreenshot(site)} title={hasScreenshot ? '查看当前页面截图' : '还没有截图'} aria-label={screenshotEntryLabel(site)}>
          <Eye size={16} />
        </button>
        <button type="button" className="open-site" onClick={() => onOpen(site)}>
          <span>{site.deleted ? '详情' : '打开'}</span>
          <ArrowUpRight size={14} weight="bold" />
        </button>
      </div>
    </footer>
  </div></article>;
}
