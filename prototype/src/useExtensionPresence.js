import { useCallback, useEffect, useState } from 'react';

const channel = 'website-workspace:extension-presence:v1';

export function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function makeNonce() {
  if (typeof window !== 'undefined' && typeof window.crypto?.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function handoffPairToExtension(code, timeoutMs = 1800) {
  return new Promise(resolve => {
    if (typeof window === 'undefined' || !code) {
      resolve({ accepted: false });
      return;
    }
    const nonce = makeNonce();
    const origin = location.origin;
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(result);
    };
    const onMessage = event => {
      const msg = event.data;
      if (event.source !== window || event.origin !== origin || msg?.channel !== channel ||
          msg.type !== 'pair-handoff-ack' || msg.nonce !== nonce) return;
      finish({ accepted: Boolean(msg.accepted) });
    };
    const timer = setTimeout(() => finish({ accepted: false }), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage({ channel, type: 'pair-handoff', nonce, server: origin, code }, origin);
  });
}

function canCheck() {
  const { protocol, hostname } = window.location;
  const hosted = protocol === 'https:' && ['wumaoqian.top', 'www.wumaoqian.top'].includes(hostname);
  const local = protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname);
  return (hosted || local) && !/Mobile|Android|iPhone|iPad/.test(navigator.userAgent);
}

export function useExtensionPresence(enabled) {
  const [presence, setPresence] = useState({ status: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const recheck = useCallback(() => setAttempt(previous => previous + 1), []);
  useEffect(() => {
    if (!enabled || !canCheck()) { setPresence({ status: 'unavailable' }); return; }
    let nonce;
    let timers = [];
    const clear = () => { timers.forEach(clearTimeout); timers = []; };
    const origin = location.origin;
    const receive = event => {
      const message = event.data;
      if (event.source !== window || event.origin !== origin || message?.channel !== channel ||
          message.type !== 'present' || !nonce || message.nonce !== nonce ||
          typeof message.version !== 'string' || !/^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(message.version)) return;
      clear();
      setPresence({ status: 'installed', version: message.version });
    };
    const probe = () => {
      clear();
      nonce = makeNonce();
      const send = () => window.postMessage({ channel, type: 'probe', nonce }, origin);
      send();
      timers.push(setTimeout(send, 250), setTimeout(send, 750),
        setTimeout(() => setPresence(prev => prev.status === 'installed' ? prev : { status: 'not-detected' }), 1500));
    };
    const onVisible = () => { if (document.visibilityState === 'visible') probe(); };
    window.addEventListener('message', receive);
    window.addEventListener('focus', probe);
    document.addEventListener('visibilitychange', onVisible);
    probe();
    return () => {
      clear();
      window.removeEventListener('message', receive);
      window.removeEventListener('focus', probe);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, attempt]);
  return { ...presence, recheck };
}
