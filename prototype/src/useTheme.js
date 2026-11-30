import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export const THEMES = [
  { id: 'light', label: '极简雾白', desc: 'Precision Studio 浅色高定', group: 'classic' },
  { id: 'dark', label: '星曜深空', desc: 'Obsidian 暗黑工作室', group: 'classic' },
  { id: 'teal', label: '青岚雅致', desc: '低饱和青岚，温润自然', group: 'classic' },
  { id: 'cyber', label: '赛博霓虹', desc: '粉青双色辉光与霓虹网格', group: 'cool' },
  { id: 'aurora', label: '北极极光', desc: '深空极光流彩与通透毛玻璃', group: 'cool' },
  { id: 'sunset', label: '落日流金', desc: '暖绒暮色与珊瑚琥珀渐变', group: 'cool' },
  { id: 'matrix', label: '黑客终端', desc: '荧光翠绿与极客控制台质感', group: 'cool' },
  { id: 'sakura', label: '樱雪琉璃', desc: '浅粉樱雪与琉璃通透卡片', group: 'cool' },
  { id: 'obsidian', label: '黑金奢曜', desc: '曜石黑底与香槟拉丝金点缀', group: 'cool' },
];

export const THEME_IDS = THEMES.map(t => t.id);
const DEMO_KEY = 'workspace-visual-theme-v1:demo';
const LAST_KEY = 'workspace-visual-theme-v1:last';

export function normalizeTheme(value) {
  return THEME_IDS.includes(value) ? value : 'light';
}

export function applyDocumentTheme(value) {
  const safe = normalizeTheme(value);
  document.documentElement.dataset.theme = safe;
  return safe;
}

export function clearLastThemeHint() {
  try { localStorage.removeItem(LAST_KEY); } catch { /* ignore */ }
}

function accountStorageKey(user, demo) {
  if (demo) return DEMO_KEY;
  return user?.id ? `workspace-visual-theme-v1:user:${user.id}` : '';
}

function readCachedTheme(key) {
  if (!key) return '';
  try {
    const saved = localStorage.getItem(key);
    return THEME_IDS.includes(saved) ? saved : '';
  } catch { return ''; }
}

function writeCachedTheme(key, value) {
  try {
    if (key) localStorage.setItem(key, value);
    localStorage.setItem(LAST_KEY, value);
  } catch { /* ignore storage restrictions */ }
}

export function useTheme({ user = null, demo = false, onUserUpdate, onError } = {}) {
  const storageKey = accountStorageKey(user, demo);
  const [theme, setThemeState] = useState(() => {
    if (!demo && user?.theme && THEME_IDS.includes(user.theme)) return user.theme;
    return readCachedTheme(storageKey) || 'light';
  });
  const requestSeq = useRef(0);

  // 当切换账号或服务端返回账户主题时，始终以服务端账户配置为准
  useEffect(() => {
    const next = (!demo && user?.theme && THEME_IDS.includes(user.theme))
      ? user.theme
      : (readCachedTheme(storageKey) || 'light');
    setThemeState(next);
    applyDocumentTheme(next);
    writeCachedTheme(storageKey, next);
  }, [demo, user?.id, user?.theme, storageKey]);

  const setTheme = useCallback(nextRaw => {
    const next = normalizeTheme(nextRaw);
    const previous = theme;
    setThemeState(next);
    applyDocumentTheme(next);
    writeCachedTheme(storageKey, next);

    if (demo || !user?.id) return;
    const seq = ++requestSeq.current;
    api.request('/api/auth/preferences', { method: 'PATCH', body: { theme: next } })
      .then(res => {
        if (seq !== requestSeq.current) return;
        if (res?.user) onUserUpdate?.(res.user);
      })
      .catch(failure => {
        if (seq !== requestSeq.current) return;
        setThemeState(previous);
        applyDocumentTheme(previous);
        writeCachedTheme(storageKey, previous);
        onError?.(failure.message || '保存主题偏好失败，请稍后重试');
      });
  }, [demo, user?.id, storageKey, theme, onUserUpdate, onError]);

  return { theme, setTheme, themes: THEMES };
}
