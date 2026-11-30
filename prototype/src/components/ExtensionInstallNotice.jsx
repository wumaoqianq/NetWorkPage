import { useState } from 'react';
import { PuzzlePiece, RocketLaunch, X } from '@phosphor-icons/react';
import { compareVersions } from '../useExtensionPresence.js';

export function ExtensionInstallNotice({ visible, presence, release, onGuide }) {
  const [dismissed, setDismissed] = useState(false);
  if (!visible || dismissed) return null;
  const isNotInstalled = presence.status === 'not-detected';
  const isOutdated = presence.status === 'installed' && release?.version && compareVersions(presence.version, release.version) < 0;
  if (!isNotInstalled && !isOutdated) return null;

  return <aside className="extension-install-notice" aria-label={isOutdated ? '浏览器扩展更新提示' : '浏览器扩展安装提示'}>
    {isOutdated ? <RocketLaunch size={23} aria-hidden="true" /> : <PuzzlePiece size={23} aria-hidden="true" />}
    <div>
      {isOutdated ? (
        <>
          <strong>浏览器扩展有新版本 v{release.version}（当前已装 v{presence.version}）</strong>
          <p>支持网页一键自动配对与一键原地更新助手，更新后不丢本地配置与待同步队列。</p>
        </>
      ) : (
        <>
          <strong>当前浏览器未检测到网站工作台扩展</strong>
          <p>支持 Windows / macOS 一键安装助手与网页一键自动配对，装好后浏览任意网页可一键收藏。</p>
        </>
      )}
    </div>
    <button type="button" className="secondary-button" onClick={onGuide}>{isOutdated ? '立即更新扩展' : '一键安装扩展'}</button>
    <button type="button" className="icon-button" aria-label="关闭扩展提示" onClick={() => setDismissed(true)}><X size={17} /></button>
  </aside>;
}
