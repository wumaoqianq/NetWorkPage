(() => {
  const channel = 'website-workspace:extension-presence:v1';
  window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== window || event.origin !== location.origin || message?.channel !== channel ||
        typeof message.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(message.nonce)) return;
    if (message.type === 'probe') {
      try {
        const version = chrome.runtime.getManifest().version;
        window.postMessage({ channel, type: 'present', nonce: message.nonce, version }, location.origin);
      } catch { /* An old document can outlive an extension reload. */ }
      return;
    }
    if (message.type === 'pair-handoff' && message.server === location.origin &&
        typeof message.code === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(message.code) &&
        typeof chrome.runtime?.sendMessage === 'function') {
      try {
        chrome.runtime.sendMessage({ type: 'web-pair-handoff', server: location.origin, code: message.code }, res => {
          const accepted = !chrome.runtime.lastError && Boolean(res?.ok);
          window.postMessage({ channel, type: 'pair-handoff-ack', nonce: message.nonce, accepted }, location.origin);
        });
      } catch {
        window.postMessage({ channel, type: 'pair-handoff-ack', nonce: message.nonce, accepted: false }, location.origin);
      }
    }
  });
})();
