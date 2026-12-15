import { useMemo, useState } from 'react';
import {
  CalendarBlank, Check, CheckSquare, Globe, MagnifyingGlass, Plus, PushPin, Repeat, Tag, Trash, X,
} from '@phosphor-icons/react';
import { Dialog } from './Dialog.jsx';
import { SiteIcon } from './SiteIcon.jsx';
import {
  PLAN_PRIORITIES,
  PLAN_RECURRENCES,
  PLAN_STATUSES,
  fromDatetimeLocalValue,
  presetDueIso,
  toDatetimeLocalValue,
} from '../plans-model.js';

export function PlanEditorDialog({ plan = null, sites = [], allTags = [], onClose, onSave, onDelete }) {
  const isEdit = Boolean(plan?.id);
  const [title, setTitle] = useState(plan?.title || '');
  const [description, setDescription] = useState(plan?.description || '');
  const [status, setStatus] = useState(plan?.status || 'todo');
  const [priority, setPriority] = useState(plan?.priority || 'medium');
  const [dueLocal, setDueLocal] = useState(() => toDatetimeLocalValue(plan?.dueAt));
  const [recurrence, setRecurrence] = useState(plan?.recurrence || 'none');
  const [pinned, setPinned] = useState(Boolean(plan?.pinned));
  const [tags, setTags] = useState(() => Array.isArray(plan?.tags) ? [...plan.tags] : []);
  const [tagInput, setTagInput] = useState('');
  const [subtasks, setSubtasks] = useState(() =>
    Array.isArray(plan?.subtasks) ? plan.subtasks.map(st => ({ ...st })) : [],
  );
  const [subtaskInput, setSubtaskInput] = useState('');
  const [siteIds, setSiteIds] = useState(() => Array.isArray(plan?.siteIds) ? [...plan.siteIds] : []);
  const [siteQuery, setSiteQuery] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const activeSites = useMemo(
    () => sites.filter(s => !s.deleted),
    [sites],
  );
  const siteMap = useMemo(() => new Map(activeSites.map(s => [s.id, s])), [activeSites]);
  const filteredSites = useMemo(() => {
    const q = siteQuery.trim().toLowerCase();
    const list = q
      ? activeSites.filter(s =>
          `${s.name} ${s.purpose || ''} ${s.category || ''}`.toLowerCase().includes(q),
        )
      : activeSites;
    return list.slice(0, 12);
  }, [activeSites, siteQuery]);

  const suggestedTags = useMemo(
    () => allTags.filter(t => !tags.includes(t)).slice(0, 8),
    [allTags, tags],
  );

  function applyPreset(preset) {
    if (preset === 'clear') {
      setDueLocal('');
      return;
    }
    setDueLocal(toDatetimeLocalValue(presetDueIso(preset)));
  }

  function addTag(raw) {
    const clean = String(raw || '').trim().slice(0, 24);
    if (!clean || tags.includes(clean) || tags.length >= 12) return;
    setTags(prev => [...prev, clean]);
    setTagInput('');
  }

  function addSubtask() {
    const clean = subtaskInput.trim().slice(0, 160);
    if (!clean || subtasks.length >= 40) return;
    setSubtasks(prev => [...prev, { id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title: clean, done: false }]);
    setSubtaskInput('');
  }

  function toggleSite(id) {
    setSiteIds(prev => {
      if (prev.includes(id)) return prev.filter(item => item !== id);
      if (prev.length >= 10) return prev;
      return [...prev, id];
    });
  }

  async function submit(event) {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('请填写计划标题');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const dueAt = fromDatetimeLocalValue(dueLocal);
      const payload = {
        title: cleanTitle,
        description: description.trim(),
        status,
        priority,
        dueAt,
        recurrence,
        pinned,
        tags,
        subtasks,
        siteIds,
      };
      await onSave(payload);
      onClose();
    } catch (failure) {
      setError(failure.message || '保存失败，请检查输入');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!onDelete || !plan?.id) return;
    setBusy(true);
    setError('');
    try {
      await onDelete(plan.id);
      onClose();
    } catch (failure) {
      setError(failure.message || '删除失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={isEdit ? '编辑计划' : '新建计划'} onClose={onClose} wide>
      <form className="plan-editor-form" onSubmit={submit}>
        <div className="plan-editor-body">
          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="plan-field">
            <label htmlFor="plan-title-input">计划标题</label>
            <input
              id="plan-title-input"
              type="text"
              maxLength={160}
              autoFocus
              required
              placeholder="例如：周五前完成服务器证书检查与备份"
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </div>

          <div className="plan-editor-grid">
            <div className="plan-field">
              <label><CalendarBlank size={14} /> 截止时间</label>
              <div className="plan-preset-row">
                <button type="button" className="plan-chip-btn" onClick={() => applyPreset('today')}>今天</button>
                <button type="button" className="plan-chip-btn" onClick={() => applyPreset('tomorrow')}>明天</button>
                <button type="button" className="plan-chip-btn" onClick={() => applyPreset('this_week')}>本周日</button>
                <button type="button" className="plan-chip-btn" onClick={() => applyPreset('next_week')}>下周</button>
                {dueLocal && <button type="button" className="plan-chip-btn is-muted" onClick={() => applyPreset('clear')}>清除</button>}
              </div>
              <input
                type="datetime-local"
                value={dueLocal}
                onChange={e => setDueLocal(e.target.value)}
                aria-label="自定义截止日期和时间"
              />
            </div>

            <div className="plan-field">
              <label><Repeat size={14} /> 周期重复</label>
              <select value={recurrence} onChange={e => setRecurrence(e.target.value)}>
                {PLAN_RECURRENCES.map(opt => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
              <small className="plan-field-hint">
                {recurrence === 'none'
                  ? '单次计划，完成后归入已完成记录。'
                  : '勾选完成后，系统会自动为你生成下一期新计划并重置子步骤。'}
              </small>
            </div>
          </div>

          <div className="plan-editor-grid plan-editor-grid-3">
            <div className="plan-field">
              <label>优先级</label>
              <div className="plan-segmented">
                {PLAN_PRIORITIES.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`plan-seg-btn prio-${opt.id} ${priority === opt.id ? 'is-active' : ''}`}
                    onClick={() => setPriority(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="plan-field">
              <label>当前状态</label>
              <div className="plan-segmented">
                {PLAN_STATUSES.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`plan-seg-btn ${status === opt.id ? 'is-active' : ''}`}
                    onClick={() => setStatus(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="plan-field">
              <label>重点标记</label>
              <button
                type="button"
                className={`plan-pin-toggle ${pinned ? 'is-active' : ''}`}
                aria-pressed={pinned}
                onClick={() => setPinned(v => !v)}
              >
                <PushPin size={15} weight={pinned ? 'fill' : 'regular'} />
                <span>{pinned ? '已置顶优先展示' : '设为置顶'}</span>
              </button>
            </div>
          </div>

          <div className="plan-field">
            <label htmlFor="plan-desc-input">备注与执行说明</label>
            <textarea
              id="plan-desc-input"
              rows={3}
              maxLength={4000}
              placeholder="补充背景、注意事项或验收标准…"
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </div>

          <div className="plan-field">
            <label><CheckSquare size={14} /> 子步骤清单 ({subtasks.filter(s => s.done).length}/{subtasks.length})</label>
            <div className="plan-inline-add">
              <input
                type="text"
                maxLength={160}
                placeholder="输入一个子步骤，按回车添加"
                value={subtaskInput}
                onChange={e => setSubtaskInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSubtask();
                  }
                }}
              />
              <button type="button" className="secondary-button small-btn" onClick={addSubtask}>
                <Plus size={14} />添加
              </button>
            </div>
            {subtasks.length > 0 && (
              <ul className="plan-subtask-editor-list">
                {subtasks.map(st => (
                  <li key={st.id} className={st.done ? 'is-done' : ''}>
                    <button
                      type="button"
                      className={`plan-mini-check ${st.done ? 'is-checked' : ''}`}
                      aria-label={st.done ? '取消完成子步骤' : '完成子步骤'}
                      onClick={() =>
                        setSubtasks(prev => prev.map(item => (item.id === st.id ? { ...item, done: !item.done } : item)))
                      }
                    >
                      {st.done && <Check size={11} weight="bold" />}
                    </button>
                    <span>{st.title}</span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="删除子步骤"
                      onClick={() => setSubtasks(prev => prev.filter(item => item.id !== st.id))}
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="plan-field">
            <label><Tag size={14} /> 标签 ({tags.length}/12)</label>
            <div className="plan-inline-add">
              <input
                type="text"
                maxLength={24}
                placeholder="输入标签后回车，如：运维、周报、学习"
                value={tagInput}
                onChange={e => setTagInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addTag(tagInput);
                  }
                }}
              />
              <button type="button" className="secondary-button small-btn" onClick={() => addTag(tagInput)}>
                添加标签
              </button>
            </div>
            {(tags.length > 0 || suggestedTags.length > 0) && (
              <div className="plan-tag-row">
                {tags.map(t => (
                  <span key={t} className="plan-tag-chip is-selected">
                    #{t}
                    <button type="button" aria-label={`移除标签 ${t}`} onClick={() => setTags(prev => prev.filter(x => x !== t))}>
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {suggestedTags.map(t => (
                  <button key={t} type="button" className="plan-tag-chip is-suggest" onClick={() => addTag(t)}>
                    + {t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeSites.length > 0 && (
            <div className="plan-field">
              <label><Globe size={14} /> 关联站内网站 ({siteIds.length}/10)</label>
              {siteIds.length > 0 && (
                <div className="plan-linked-selected">
                  {siteIds.map(id => {
                    const site = siteMap.get(id);
                    if (!site) return null;
                    return (
                      <span key={id} className="plan-site-chip is-removable">
                        <SiteIcon site={site} small />
                        <span>{site.name}</span>
                        <button type="button" aria-label={`取消关联 ${site.name}`} onClick={() => toggleSite(id)}>
                          <X size={11} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="plan-site-search">
                <MagnifyingGlass size={14} />
                <input
                  type="text"
                  placeholder="搜索已收藏的网站并点击关联，执行计划时可一键直达…"
                  value={siteQuery}
                  onChange={e => setSiteQuery(e.target.value)}
                />
              </div>
              <div className="plan-site-picker">
                {filteredSites.map(site => {
                  const picked = siteIds.includes(site.id);
                  return (
                    <button
                      key={site.id}
                      type="button"
                      className={`plan-site-pick-item ${picked ? 'is-picked' : ''}`}
                      onClick={() => toggleSite(site.id)}
                    >
                      <SiteIcon site={site} small />
                      <span className="plan-site-pick-name">{site.name}</span>
                      {picked && <Check size={13} weight="bold" />}
                    </button>
                  );
                })}
                {filteredSites.length === 0 && <span className="plan-site-picker-empty">没有匹配的收藏网站</span>}
              </div>
            </div>
          )}
        </div>

        <footer className="dialog-actions plan-editor-footer">
          {isEdit && onDelete ? (
            <div className="plan-delete-zone">
              {!confirmDelete ? (
                <button type="button" className="text-button is-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
                  <Trash size={15} />删除计划
                </button>
              ) : (
                <div className="plan-delete-confirm">
                  <span>确认永久删除？</span>
                  <button type="button" className="danger-button small-btn" disabled={busy} onClick={handleDelete}>确认删除</button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button>
                </div>
              )}
            </div>
          ) : (
            <span />
          )}
          <div className="plan-editor-submit-group">
            <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button>
            <button type="submit" className="primary-button" disabled={busy}>
              {busy ? '保存中…' : isEdit ? '保存修改' : '创建计划'}
            </button>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}
