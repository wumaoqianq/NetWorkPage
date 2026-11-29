import { useState } from 'react';
import { Dialog } from './Dialog.jsx';
import { api } from '../api.js';

export function CollectionMembers({ group, sites, onClose, onRefresh }) {
  const [baseline] = useState(() => sites.filter(site => !site.deleted && !site.archived));
  const [selected, setSelected] = useState(() => new Set(baseline.filter(site => site.collections.includes(group.id)).map(site => site.id)));
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const visible = baseline.filter(site => `${site.name} ${site.category} ${site.notes}`.toLowerCase().includes(query.toLowerCase()));
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const members = baseline.filter(site => selected.has(site.id) !== site.collections.includes(group.id))
      .map(site => ({ id: site.id, version: site.version, included: selected.has(site.id) }));
    setBusy(true); setError('');
    try {
      if (members.length) await api.request(`/api/collections/${group.id}`, { method: 'PATCH', body: { members } });
      await onRefresh(); onClose();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Dialog title={`整理工作集 · ${group.name}`} onClose={busy ? () => {} : onClose} wide>
    <form className="member-editor" onSubmit={save}>
      <p>从网站库选择成员，已选 {selected.size} 个。移出工作集后仍可在网站库找到。</p>
      <input aria-label="搜索工作集成员" placeholder="搜索网站名称、分类或备注" value={query} onChange={event => setQuery(event.target.value)} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="member-list">{visible.map(site => <label key={site.id}>
        <input type="checkbox" disabled={busy} checked={selected.has(site.id)} onChange={event => setSelected(current => {
          const next = new Set(current); if (event.target.checked) next.add(site.id); else next.delete(site.id); return next;
        })} />
        <span><strong>{site.name}</strong><small>{site.category || '未分类'} · {site.description || site.purpose || site.endpoints[0].url}</small></span>
      </label>)}{!visible.length && <p className="muted">{query ? '没有匹配的网站' : '网站库还没有可加入的网站'}</p>}</div>
      <footer className="dialog-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button><button className="primary-button" type="submit" disabled={busy}>{busy ? '正在保存…' : '保存成员'}</button></footer>
    </form>
  </Dialog>;
}
