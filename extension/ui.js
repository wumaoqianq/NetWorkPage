export const $ = selector => document.querySelector(selector);
export async function send(message) {
  let timer;
  let result;
  try {
    result = await Promise.race([chrome.runtime.sendMessage(message), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('后台响应超时，正在核对本机保存状态。'), { code: 'response_timeout' })), 10000);
    })]);
  } finally { clearTimeout(timer); }
  if (!result?.ok) throw Object.assign(new Error(result?.error || '扩展后台暂时不可用，请重新打开。'),
    { code: result?.code, status: result?.status });
  return result.data;
}
export function showMessage(value, error = false) {
  const element = $('#message');
  element.textContent = value;
  element.classList.toggle('error', error);
}
export function queueLabel(summary) {
  return `待同步 ${summary.current} 条${summary.other ? ` · 其他账号/服务器保留 ${summary.other} 条` : ''}`;
}
export function permissionPattern(server) {
  return `${new URL(server).origin}/*`;
}
