import { useEffect, useState } from 'react';

const PALETTES = [
  ['#0f9f76', '#0ea5e9'],
  ['#6366f1', '#06b6d4'],
  ['#ec4899', '#8b5cf6'],
  ['#f59e0b', '#ef4444'],
  ['#14b8a6', '#3b82f6'],
  ['#10b981', '#6366f1'],
];

function pickPalette(seed) {
  let hash = 0;
  const text = String(seed || '');
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return PALETTES[hash % PALETTES.length];
}

export function UserAvatar({ user, size = 36, className = '' }) {
  const url = user?.avatarUrl || '';
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [url]);

  const label = (user?.name || user?.email || '我').trim();
  const initial = Array.from(label)[0]?.toUpperCase() || '我';
  const [from, to] = pickPalette(user?.accountId || user?.email || label);
  const style = {
    width: size,
    height: size,
    minWidth: size,
    fontSize: Math.max(11, Math.round(size * 0.42)),
    ...(!url || broken ? { background: `linear-gradient(135deg, ${from}, ${to})` } : {}),
  };

  return (
    <span className={`user-avatar ${className}`.trim()} style={style} aria-hidden="true">
      {url && !broken ? (
        <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}
