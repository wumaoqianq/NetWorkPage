import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, ArrowUpRight, ClockCounterClockwise, FolderSimple, MagnifyingGlass, Plus, PushPin, PuzzlePiece, Trash } from '@phosphor-icons/react';
import { SiteCard } from './SiteCard.jsx';
import { SiteIcon } from './SiteIcon.jsx';
import { cardGap } from '../card-preferences.js';
import { recentItems } from '../layout.js';
import { useCardGrid } from '../useCardGrid.js';

export function WorkspaceContent({ sites, visible, recent, collections = [], view, query, chip, category = '', collection, mode, sort = 'pinned', cardTarget = 260, onSelectCollection, onGoHome, onDetails, onOpen, onEdit, onPatch, onRemove, onClear, onAdd, onGuide, onRemovePreview, onViewScreenshot, onRefreshIcon, onShareMail }) {
  const [gridElement, setGridElement] = useState(null);
  const gridRef = useCallback(node => setGridElement(node), []);
  const grid = useCardGrid({ element: gridElement, target: cardTarget, mode });
  const [limit, setLimit] = useState(40);
  useEffect(() => setLimit(40), [query, view, chip, category, collection, mode]);
  const recentShown = view === 'home' && !query && !collection ? recentItems(recent, sites) : [];
  if (view === 'collections' && !collection && !query && chip === '全部') return <section className={`collection-grid ${mode === 'list' ? 'list-collections' : ''}`}>{collections.map(group => {
    const members = sites.filter(s => !s.deleted && !s.archived && s.collections?.includes(group.id));
    return <button type="button" className="collection-card" key={group.id} onClick={() => onSelectCollection(group.id)}><span className="collection-folder"><FolderSimple size={26} weight="duotone" /></span><h2>{group.name}</h2><p>{group.description}</p><div className="collection-footer"><span>{members.length} 个网站</span><ArrowRight size={19} /></div></button>;
  })}</section>;
  const activeCollection = collection ? collections.find(c => c.id === collection) : null;
  const filteredEmpty = !query && Boolean(chip !== '全部' || collection || category);
  const passiveView = !query && !filteredEmpty && (view === 'archive' || view === 'trash');
  const EmptyIcon = view === 'archive' && !query && !filteredEmpty ? Archive : view === 'trash' && !query && !filteredEmpty ? Trash : MagnifyingGlass;
  const emptyTitle = collection ? '这个工作集还没有成员'
    : filteredEmpty ? '当前筛选下没有网站'
      : view === 'archive' ? '还没有归档网站'
        : view === 'trash' ? '回收站是空的'
          : '这里还没有网站';
  const emptyDescription = collection ? '点击页面上方的“选择成员”，从现有网站库加入网站。'
    : query || filteredEmpty ? '试试名称、简介、备注、标签或地址；也可以清空当前分类筛选。'
      : view === 'archive' ? '暂时不常用但想留着参考的网站，可以在卡片菜单里归档到这里，随时恢复。'
        : view === 'trash' ? '移入回收站的网站会暂时留在这里，随时可以恢复或永久删除。'
          : '先收藏一个网站，再为它补一句用途。';
  // 主标题栏（workspace-bar）已经展示视图名和数量，只保留搜索结果小标题或工作集简介，避免标题重复。
  const heading = query
    ? <div className="section-heading library-heading"><h2>搜索结果</h2><span>{visible.length} 个结果</span></div>
    : activeCollection?.description ? <p className="collection-view-lead">{activeCollection.description}</p> : null;
  const gridStyle = mode === 'list' ? undefined : {
    '--card-target': `${cardTarget}px`,
    gap: `${cardTarget <= 220 ? cardGap(cardTarget) : 20}px`,
    gridTemplateColumns: cardTarget <= 220
      ? (grid.ready ? `repeat(${grid.columns}, minmax(0, 1fr))` : undefined)
      : `repeat(auto-fill, minmax(min(100%, ${cardTarget >= 320 ? 360 : 320}px), 1fr))`,
  };
  const shown = visible.slice(0, limit);
  // 首页 + 置顶优先排序时，把置顶与其余网站分成两个区块，给页面一个明确的第一视觉落点。
  const pinnedShown = view === 'home' && !query && !collection && sort === 'pinned' ? shown.filter(site => site.pinned) : [];
  const splitSections = pinnedShown.length > 0 && pinnedShown.length < shown.length;
  const renderCard = (site, index) => <SiteCard key={site.id} site={site} mode={mode} lazy={index >= 8} onDetails={onDetails} onOpen={onOpen} onEdit={onEdit} onPatch={onPatch} onRemove={onRemove} onGuide={onGuide} onRemovePreview={onRemovePreview} onViewScreenshot={onViewScreenshot} onRefreshIcon={onRefreshIcon} onShareMail={onShareMail} />;
  const gridClass = `site-grid ${mode === 'list' ? 'list-view' : ''}`;
  const cards = splitSections ? <>
    <div className="site-group-heading"><h2><PushPin size={13} weight="fill" />置顶</h2><span>{pinnedShown.length}</span></div>
    <div ref={gridRef} className={gridClass} style={gridStyle}>{pinnedShown.map(renderCard)}</div>
    <div className="site-group-heading"><h2>其余网站</h2><span>{visible.length - pinnedShown.length}</span></div>
    <div className={gridClass} style={gridStyle}>{shown.filter(site => !site.pinned).map((site, index) => renderCard(site, index + pinnedShown.length))}</div>
  </> : <div ref={gridRef} className={gridClass} style={gridStyle}>{shown.map(renderCard)}</div>;
  return <>
    <section className={`sites-section ${splitSections ? 'is-grouped' : ''}`}>{heading}
      {visible.length ? <>{cards}
        {limit < visible.length && <div className="load-more"><button type="button" className="secondary-button" onClick={() => setLimit(current => current + 40)}>加载更多（剩余 {visible.length - limit} 个）</button><small>搜索始终覆盖已载入的完整资料，分批只限制卡片和图片请求。</small></div>}</> : <div className="empty-state empty-results"><EmptyIcon size={30} weight="duotone" /><h3>{query ? <>没有找到「<strong>{query}</strong>」</> : emptyTitle}</h3><p>{emptyDescription}</p><div className="empty-actions">{passiveView ? (onGoHome && <button type="button" className="secondary-button" onClick={onGoHome}>返回工作台</button>) : <><button type="button" className="secondary-button" onClick={query || filteredEmpty ? onClear : onAdd}>{query || filteredEmpty ? '清空搜索与筛选' : <><Plus size={17} />收藏网站</>}</button>{!query && !filteredEmpty && <button type="button" className="text-button" onClick={onGuide}><PuzzlePiece size={17} />安装扩展，浏览时一键收藏</button>}</>}</div></div>}
    </section>
    {recentShown.length > 0 && <section className="recent-section"><div className="site-group-heading"><h2><ClockCounterClockwise size={13} weight="bold" />最近打开</h2></div><div className="recent-grid">{recentShown.map(site => <button type="button" className="recent-item" key={site.id} title={site.notes || site.description || site.purpose || site.name} onClick={() => onOpen(site)}><SiteIcon site={site} small /><span className="recent-copy"><strong>{site.name}</strong></span><ArrowUpRight size={12} weight="bold" /></button>)}</div></section>}
  </>;
}
