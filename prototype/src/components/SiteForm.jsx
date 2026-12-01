import { useState } from 'react';
import { Plus, Trash } from '@phosphor-icons/react';
import { categories as defaultCategories, collections as defaultCollections } from '../data.js';
import { canViewScreenshot, isSafeUrl, validateSiteInput } from '../model.js';
import { api } from '../api.js';
import { Dialog } from './Dialog.jsx';

function createDraft(site) {
  return site ? { description: '', homepageUrl: '', ...structuredClone(site) } : {
    name: '', description: '', homepageUrl: '', purpose: '', notes: '', tags: [], category: '', kind: 'external', icon: 'generic',
    pinned: false, inbox: false, collections: [], accounts: [],
    endpoints: [{ id: crypto.randomUUID(), label: '默认入口', url: '', scope: '公网' }],
  };
}

export function SiteForm({ site, initialCategory = '', initialCollection = '', categories = defaultCategories, collections = defaultCollections, demo = false, onClose, onSave, onViewScreenshot, onRefreshIcon, onUploadIcon, onRefreshOrganization }) {
  const [draft, setDraft] = useState(() => {
    const value = createDraft(site);
    if (!site) {
      value.category = categories.includes(initialCategory) ? initialCategory : '';
      value.collections = collections.some(group => group.id === initialCollection) ? [initialCollection] : [];
    }
    return value;
  });
  const [tags, setTags] = useState(site?.tags.join('，') || '');
  const [aliases, setAliases] = useState(site?.aliases?.join('，') || '');
  const [newCategory, setNewCategory] = useState('');
  const [extraCategories, setExtraCategories] = useState([]);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [original] = useState(() => JSON.stringify(draft));
  const allCategories = [...new Set([...categories, ...extraCategories])];
  const [error, setError] = useState('');
  const [tab, setTab] = useState('basic');
  const [mediaBusy, setMediaBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const field = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  const entryField = (index, key, value) => field('endpoints', draft.endpoints.map((e, i) => i === index ? { ...e, [key]: value } : e));
  const accountField = (index, key, value) => field('accounts', draft.accounts.map((a, i) => i === index ? { ...a, [key]: value } : a));
  function requestClose() {
    if (saving || mediaBusy || categoryBusy) return;
    if (JSON.stringify(draft) !== original || tags !== (site?.tags?.join('，') || '') || aliases !== (site?.aliases?.join('，') || '')) setConfirmClose(true);
    else onClose();
  }
  function removeEntry(id) {
    setDraft(current => {
      const endpoints = current.endpoints.filter(entry => entry.id !== id);
      if (!endpoints.length) return current;
      return { ...current, endpoints,
        defaultEndpointId: current.defaultEndpointId === id ? endpoints[0].id : current.defaultEndpointId,
        accounts: current.accounts.map(account => account.endpointId === id ? { ...account, endpointId: '' } : account) };
    });
  }
  async function changeIcon(action) {
    setMediaBusy(true);
    try {
      const result = await action();
      if (Number.isInteger(result?.siteVersion)) field('version', result.siteVersion);
    } catch (failure) { setError(failure.message); }
    finally { setMediaBusy(false); }
  }
  async function createCategory() {
    if (!newCategory.trim() || categoryBusy) return;
    setCategoryBusy(true); setError('');
    try {
      await api.request('/api/categories', { method: 'POST', body: { name: newCategory.trim() } });
      setExtraCategories(current => [...current, newCategory.trim()]);
      field('category', newCategory.trim()); setNewCategory('');
      if (onRefreshOrganization) await onRefreshOrganization();
    } catch (failure) { setError(failure.message); }
    finally { setCategoryBusy(false); }
  }
  async function submit(event) {
    event.preventDefault();
    if (saving || mediaBusy || categoryBusy) return;
    const problem = validateSiteInput(draft);
    if (problem) { setError(problem); setTab('basic'); return; }
    if (new Set(draft.endpoints.map(entry => new URL(entry.url.trim()).href)).size !== draft.endpoints.length) {
      setError('同一网站的访问入口不能使用重复地址。'); setTab('basic'); return;
    }
    if (draft.accounts.some(account => account.loginUrl && !isSafeUrl(account.loginUrl))) {
      setError('账号登录页必须填写有效的 HTTP 或 HTTPS 地址。'); setTab('accounts'); return;
    }
    setSaving(true); setError('');
    try {
      const payload = { ...draft, id: site?.id || crypto.randomUUID(), name: draft.name.trim(),
        description: draft.description.trim(), homepageUrl: draft.homepageUrl.trim(), purpose: draft.purpose.trim(),
        aliases: [...new Set(aliases.split(/[,，]/).map(t => t.trim()).filter(Boolean))].slice(0, 20),
        tags: [...new Set(tags.split(/[,，]/).map(t => t.trim()).filter(Boolean))].slice(0, 30),
        inbox: draft.inbox === true };
      if (site && payload.description === (site.description || '').trim()) delete payload.description;
      await onSave(payload);
      onClose();
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }
  return <Dialog title={site ? '编辑网站资料' : '收藏一个新网站'} onClose={requestClose} wide>
    <form onSubmit={submit} className="site-form" noValidate>
      <div className="detail-tabs" role="group" aria-label="资料分区">{[
        ['basic', '网站与入口'], ['organization', '分类与整理'],
        ['accounts', '账号说明'], ...(site && !demo ? [['media', '图标与截图']] : []),
      ].map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} className={tab === key ? 'selected' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>
      <div className="form-scroll">
        {confirmClose && <div className="unsaved-warning" role="alert"><p>还有未保存的修改，是否继续编辑？</p><button className="secondary-button" type="button" onClick={() => setConfirmClose(false)}>继续编辑</button><button className="text-button danger-text" type="button" onClick={onClose}>放弃修改</button></div>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {tab === 'basic' ? <>
          <label className="field">网站名称 <span className="required">*</span><input name="name" value={draft.name} maxLength={100} onChange={e => field('name', e.target.value)} placeholder="例如：图片批量处理工具" required /></label>
          <div className="field"><span>访问入口 <span className="required">*</span></span>{draft.endpoints.map((entry, i) => <div className="entry-form" key={entry.id}>
            <div className="entry-form-heading"><strong>入口 {i + 1}{entry.id === (draft.defaultEndpointId || draft.endpoints[0].id) && <em className="entry-default-badge">默认</em>}</strong>{draft.endpoints.length > 1 && <button className="icon-button danger-text" type="button" aria-label={`删除入口${i + 1}`} onClick={() => removeEntry(entry.id)}><Trash size={17} /></button>}</div>
            <input aria-label={`入口${i + 1}名称`} value={entry.label} maxLength={100} onChange={e => entryField(i, 'label', e.target.value)} placeholder="入口名称" />
            <div className="entry-url-row"><input aria-label={`入口${i + 1}网址`} value={entry.url} maxLength={2048} onChange={e => entryField(i, 'url', e.target.value)} placeholder="https://example.com" inputMode="url" required /><select aria-label={`入口${i + 1}访问条件`} value={entry.scope} onChange={e => entryField(i, 'scope', e.target.value)}>{['公网', '局域网', '本机', '需 VPN'].map(s => <option key={s}>{s}</option>)}</select></div>
          </div>)}{draft.endpoints.length < 20 && <button className="text-button add-entry" type="button" onClick={() => field('endpoints', [...draft.endpoints, { id: crypto.randomUUID(), label: '其他入口', url: '', scope: '公网' }])}><Plus size={17} />添加一个访问入口</button>}</div>
          {draft.endpoints.length > 1 && <label className="field">默认访问入口<select value={draft.defaultEndpointId || draft.endpoints[0].id} onChange={e => field('defaultEndpointId', e.target.value)}>{draft.endpoints.map(entry => <option key={entry.id} value={entry.id}>{entry.label || entry.url || '未命名入口'}</option>)}</select></label>}
          <label className="field">简介 <span className="character-count">{draft.description.length}/500</span><textarea rows={3} name="description" value={draft.description} maxLength={500} onChange={e => field('description', e.target.value)} placeholder="这个网站是什么、提供什么服务？" /></label>
          <p className="field-help">简介描述网站是什么；“我的用途”记录你为什么收藏。来源：{site?.descriptionSource === 'page_meta' ? '页面描述' : site?.descriptionSource === 'server_meta' ? '服务器元信息' : '手动'}。</p>
          <label className="field">我的用途<textarea rows={2} name="purpose" value={draft.purpose} maxLength={1000} onChange={e => field('purpose', e.target.value)} placeholder="以后你会因为什么来找它？" /></label>
          <label className="field">网站类型<select value={draft.kind} onChange={e => field('kind', e.target.value)}><option value="external">第三方网站</option><option value="selfhosted">自己部署的服务</option></select></label>
          <label className="field">我的备注<textarea value={draft.notes} maxLength={10000} rows={3} onChange={e => field('notes', e.target.value)} placeholder="记下使用经验、限制或容易忘记的事情。请勿填写密码。" /></label>

          <label className="field">首页地址 <span className="muted">· 选填</span><input name="homepageUrl" type="url" value={draft.homepageUrl || ''} maxLength={2048} onChange={e => field('homepageUrl', e.target.value)} placeholder="https://example.com/" /></label>
        </> : tab === 'organization' ? <>
          <label className="field">网站分类<select value={draft.category} onChange={e => field('category', e.target.value)}><option value="">未分类</option>{allCategories.map(c => <option key={c}>{c}</option>)}</select></label>
          <p className="field-help">分类用于网站库筛选，一个网站可选一个分类。</p>{!demo && <div className="inline-form"><input aria-label="即时新建分类" value={newCategory} maxLength={100} onChange={event => setNewCategory(event.target.value)} placeholder="新分类名称" /><button type="button" className="secondary-button" disabled={categoryBusy || !newCategory.trim()} onClick={createCategory}>新建并选中</button></div>}
          <label className="field">标签<input value={tags} maxLength={250} onChange={e => setTags(e.target.value)} placeholder="用逗号分隔，例如：图片压缩，批量处理" /></label>
          <label className="field">别名与搜索关键词<input value={aliases} maxLength={500} onChange={e => setAliases(e.target.value)} placeholder="用逗号分隔，例如：图片瘦身，压图工具" /></label>

          <div className="field"><span>加入工作集</span><small className="muted">按任务组合网站，可多选。</small><div className="checkbox-group">{collections.map(c => <label key={c.id}><input type="checkbox" checked={draft.collections.includes(c.id)} onChange={e => field('collections', e.target.checked ? [...draft.collections, c.id] : draft.collections.filter(id => id !== c.id))} />{c.name}</label>)}</div></div>
          <label className="checkbox-line"><input type="checkbox" checked={Boolean(draft.pinned)} onChange={e => field('pinned', e.target.checked)} />置顶优先显示（不影响是否出现在首页）</label>
        </> : tab === 'media' ? <div className="site-media-actions">
          <p>图标和截图单独保存，可在这里查看原图或更换图标。</p>
          {canViewScreenshot(site) && <button type="button" className="secondary-button" onClick={() => onViewScreenshot(site)}>查看截图</button>}
          {!canViewScreenshot(site) && <small className="muted">当前没有截图。</small>}
          <button type="button" className="secondary-button" disabled={mediaBusy || saving} onClick={() => changeIcon(() => onRefreshIcon(draft))}>重新获取图标</button>
          <label className="field">上传 PNG / WebP 图标<input type="file" accept="image/png,image/webp" disabled={mediaBusy || saving} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = '';
            if (file) void changeIcon(() => onUploadIcon(draft, file));
          }} /></label>
        </div> : <><p className="info-banner">只记录账号用途和登录方式，密码请保存在独立密码管理器中。请勿在此填写密码、恢复码或 API 密钥。</p>{draft.accounts.map((account, i) => <div className="entry-form" key={i}><div className="entry-form-heading"><strong>账号 {i + 1}</strong><button className="icon-button danger-text" type="button" aria-label={`移除账号${i + 1}`} onClick={() => field('accounts', draft.accounts.filter((_, n) => i !== n))}><Trash size={17} /></button></div><label className="field">账号用途<input value={account.label} onChange={e => accountField(i, 'label', e.target.value)} placeholder="日常使用 / 管理员" maxLength={60} /></label><label className="field">用户名或邮箱<input value={account.username} onChange={e => accountField(i, 'username', e.target.value)} maxLength={200} /></label><label className="field">登录方式<select value={account.method} onChange={e => accountField(i, 'method', e.target.value)}>{['邮箱密码', '用户名密码', 'Google 登录', '微信登录', '统一身份登录', '无需登录'].map(m => <option key={m}>{m}</option>)}</select></label><label className="field">关联入口<select value={account.endpointId || ''} onChange={e => accountField(i, 'endpointId', e.target.value)}><option value="">网站通用</option>{draft.endpoints.map(entry => <option key={entry.id} value={entry.id}>{entry.label || entry.url}</option>)}</select></label><label className="field">登录页网址（可选）<input value={account.loginUrl || ''} maxLength={2000} placeholder="留空则使用网站入口" onChange={e => accountField(i, 'loginUrl', e.target.value)} /></label><label className="field">登录备注<input value={account.notes} onChange={e => accountField(i, 'notes', e.target.value)} maxLength={300} placeholder="例如：使用工作邮箱对应的账号" /></label></div>)}<button className="secondary-button full-width" type="button" disabled={draft.accounts.length >= 20} onClick={() => field('accounts', [...draft.accounts, { label: '', username: '', method: '邮箱密码', notes: '' }])}><Plus size={18} />添加账号说明</button></>}
      </div>
      <footer className="form-footer"><span className="muted small-text">{demo ? '本次演示仅保存在内存' : '资料仅保存到你的账号'}</span><button type="button" className="secondary-button" disabled={saving || mediaBusy || categoryBusy} onClick={requestClose}>取消</button><button type="submit" className="primary-button" disabled={saving || mediaBusy || categoryBusy}>{saving ? '正在保存…' : site ? '保存修改' : '收藏网站'}</button></footer>
    </form>
  </Dialog>;
}
