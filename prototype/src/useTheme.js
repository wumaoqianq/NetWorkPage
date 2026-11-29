import { useEffect, useState } from 'react';

export const THEMES = [
  { id: 'light', label: '极简雾白', desc: '现代冷白，清晰轻盈', group: 'classic' },
  { id: 'dark', label: '星曜深空', desc: '深邃石墨，克制微光', group: 'classic' },
  { id: 'teal', label: '青岚雅致', desc: '低饱和青岚，温润自然', group: 'classic' },
  { id: 'cyber', label: '赛博霓虹', desc: '粉青双色辉光与霓虹网格', group: 'cool' },
  { id: 'aurora', label: '北极极光', desc: '深空极光流彩与通透毛玻璃', group: 'cool' },
  { id: 'sunset', label: '落日流金', desc: '暖绒暮色与珊瑚琥珀渐变', group: 'cool' },
  { id: 'matrix', label: '黑客终端', desc: '荧光翠绿与极客控制台质感', group: 'cool' },
  { id: 'sakura', label: '樱雪琉璃', desc: '浅粉樱雪与琉璃通透卡片', group: 'cool' },
  { id: 'obsidian', label: '黑金奢曜', desc: '曜石黑底与香槟拉丝金点缀', group: 'cool' },
];

export const THEME_IDS = THEMES.map(t => t.id);
const KEY = 'workspace-visual-theme-v1';

export function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY);
      return THEME_IDS.includes(saved) ? saved : 'light';
    } catch { return 'light'; }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch { /* ignore storage restrictions */ }
  }, [theme]);

  return { theme, setTheme, themes: THEMES };
}
