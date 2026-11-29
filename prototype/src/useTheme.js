import { useEffect, useState } from 'react';

export const THEMES = [
  { id: 'light', label: '极简雾白', desc: '现代极简冷白，清晰轻盈' },
  { id: 'dark', label: '星曜深空', desc: '深邃石墨暗色，克制微光' },
  { id: 'teal', label: '青岚雅致', desc: '低饱和青岚浅色，自然温润' },
];

const KEY = 'workspace-visual-theme-v1';

export function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY);
      return THEMES.some(t => t.id === saved) ? saved : 'light';
    } catch { return 'light'; }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch { /* ignore storage restrictions */ }
  }, [theme]);

  return { theme, setTheme, themes: THEMES };
}
