import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { Dialog } from './Dialog.jsx';

const stages = {
  verified: '发布包已验证', maintenance_on: '维护中', backed_up: '已备份',
  backup_verified: '备份已试恢复', migrating: '正在迁移', migrated: '迁移完成',
  switched: '正在验证新版', complete: '升级完成', failed: '升级失败',
  rollback_restored: '已恢复备份，正在检查旧版', rolled_back: '已回退到旧版',
  rollback_failed: '回退未完成，需要管理员处理',
};

function releaseLink(repo, tag) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?$/.test(tag)) return null;
  return `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
}

export function UpdateSettings() {
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [operationError, setOperationError] = useState('');
  const closeConfirmation = useCallback(() => {
    setConfirming(null); setPassword(''); setConfirmation(''); setOperationError('');
  }, []);
  const refresh = useCallback(async () => {
    try {
      const data = await api.request('/api/update/status');
      setState({ data });
    } catch (error) {
      setState(previous => ({ data: previous.data, error: error.message }));
    }
  }, []);
  useEffect(() => {
    void refresh();
    let pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try { await refresh(); } finally { pending = false; }
    }, 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  const data = state.data;
  const latest = data?.available;
  const link = latest && !data?.testEnvironment && releaseLink(data.repo, latest.tag);
  const last = data?.lastUpgrade;
  const job = data?.job;
  const running = ['queued', 'checking', 'applying'].includes(job?.phase);
  const prepared = job?.phase === 'ready' && job.version === latest?.version && job.current === data.currentVersion
    && Date.now() / 1000 - job.at < 1800;
  const activity = { queued: '已受理，等待更新服务', checking: '正在下载并验证签名',
    ready: '签名与安装包预检通过', applying: '正在备份、安装和验证', complete: '更新已完成', failed: '操作未完成' };
  const availability = {
    update: `发现新版本 ${latest?.version || ''}`,
    current: '当前轨道暂无更新', unavailable: '暂时无法连接 GitHub，收藏和同步不受影响。',
  };
  async function perform(action) {
    if (busy) return;
    setBusy(action); setOperationError('');
    try {
      if (action === 'check') await api.request('/api/update/check', { method: 'POST' });
      else {
        const version = action === 'apply' ? confirming : latest.version;
        await api.request('/api/update/request', { method: 'POST', body: {
          action, version, ...(action === 'apply' ? { password, confirmation } : {}),
        } });
        setState(previous => ({ data: { ...previous.data, job: { phase: 'queued', version } } }));
      }
      if (action === 'apply') closeConfirmation();
    } catch (error) {
      setOperationError(error.message);
    } finally {
      await refresh(); setBusy('');
    }
  }
  return <section className="detail-section" aria-busy={Boolean(state.loading)}>
    {state.loading && <p role="status" className="muted">正在读取更新状态…</p>}
    {state.error && <p role="alert" className="form-error">{running ? '服务暂时不可达，正在等待更新期间的重启。' : state.error} <button type="button" className="text-button" onClick={refresh}>重新读取</button></p>}
    {operationError && !confirming && <p role="alert" className="form-error">{operationError}</p>}
    {data && <>
      {data.testEnvironment && <p className="info-banner">本地升级测试环境 · 使用本机签名测试包和独立测试数据。</p>}
      <div className="update-version-row">
        <div><small>当前版本</small><strong>{data.currentVersion === 'unknown' ? '开发环境' : data.currentVersion}</strong></div>
        <div><small>发布轨道</small><strong>{data.track === 'prerelease' ? '预发布' : '稳定版'}</strong></div>
        <div><small>可用更新</small><strong>{latest?.version || '—'}</strong></div>
      </div>
      <p role="status">{availability[data.upstream] || '暂无可用的检查记录'}</p>
      <ol className="update-steps" aria-label="更新流程">
        <li><strong>检查版本</strong><small>{latest ? `发现 ${latest.version}` : '获取当前发布轨道的可用版本'}</small></li>
        <li><strong>签名预检</strong><small>{prepared ? '当前安装包已通过验证' : '下载并校验安装包，再确认目标版本'}</small></li>
        <li><strong>备份与安装</strong><small>管理员确认后进入维护并创建恢复备份</small></li>
        <li><strong>健康检查</strong><small>新版启动验证通过后恢复业务，失败尝试回退</small></li>
      </ol>
      {data.lastCheck && <p className="small-text muted">上次检查：{new Date(data.lastCheck).toLocaleString('zh-CN')}</p>}
      {link && <p><a href={link} target="_blank" rel="noreferrer">查看 GitHub 发布说明</a></p>}
      {data.maintenance && <p role="status">工作台正在维护，扩展收藏会保留在本地队列。</p>}
      {job?.phase && <div className="update-progress" role="status"><strong>{activity[job.phase]}</strong>{job.version && <span>{job.version}</span>}{job.message && <p>{job.message}</p>}</div>}
      {last?.stage && <p>最近升级：{stages[last.stage] || '请查看服务器记录'}{last.target && `（目标 ${last.target}）`}</p>}
      {last?.timerFailures?.length > 0 && <p role="alert">部分定时任务未恢复，请检查服务器升级日志。</p>}
      <div className="settings-actions">
        <button type="button" className="secondary-button" onClick={() => perform('check')} disabled={Boolean(busy || running || data.currentVersion === 'unknown')}>{busy === 'check' ? '正在检查…' : '检查更新'}</button>
        {data.canApply && latest && !data.maintenance && (prepared
          ? <button type="button" className="primary-button" disabled={Boolean(busy || running)} onClick={() => setConfirming(latest.version)}>确认安装</button>
          : <button type="button" className="primary-button" disabled={Boolean(busy || running)} onClick={() => perform('precheck')}>{busy === 'precheck' ? '正在提交…' : '开始安全预检'}</button>)}
      </div>
      {!data.canApply && <p className="small-text muted">{data.deploymentReason || '此部署尚未启用网页安装服务。'}</p>}
      {data.testUrl && <p><a className="secondary-button" href={data.testUrl}>打开在线升级测试环境</a></p>}
    </>}
    {confirming && createPortal(<Dialog title={`安装 ${confirming}`} onClose={closeConfirmation}>
      <form className="settings-content" onSubmit={event => { event.preventDefault(); void perform('apply'); }}>
        <p>安装会暂时停止网站写入。服务会先备份并验证恢复，再切换到新版本。</p>
        <label className="field">输入目标版本确认<input value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
        <label className="field">当前管理员密码<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
        {operationError && <p role="alert" className="form-error">{operationError}</p>}
        <div className="settings-actions"><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={closeConfirmation}>取消</button><button type="submit" className="primary-button" disabled={Boolean(busy || running || !prepared || confirmation !== confirming || !password)}>{busy === 'apply' ? '正在提交…' : '开始安装'}</button></div>
      </form>
    </Dialog>, document.body)}
  </section>;
}
