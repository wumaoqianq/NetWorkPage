import { api } from './api.js';

export const PLAN_FILE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const PLAN_MAX_ATTACHMENTS = 10;

const SAFE_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const DOC_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|txt|md|markdown|csv|rtf|odt|ods|odp|json|xml|ya?ml)$/i;

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
}

export function isImageAttachment(att) {
  return Boolean(att && att.kind === 'image' && att.previewUrl);
}

export function fileExt(name) {
  const clean = String(name || '').trim();
  const idx = clean.lastIndexOf('.');
  return idx > 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

export async function uploadPlanFile(file, { demo = false, onProgress = () => {}, signal } = {}) {
  if (!file || !file.size) throw new Error('不能上传空文件');
  if (file.size > PLAN_FILE_MAX_BYTES) {
    throw new Error(`「${file.name}」超过 10 MB 限制（当前 ${formatFileSize(file.size)}）`);
  }

  if (demo) {
    onProgress(100);
    const isImg = SAFE_IMAGE_MIMES.has(file.type);
    const blobUrl = URL.createObjectURL(file);
    return {
      id: `demo-file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name || '未命名文件',
      mime: file.type || 'application/octet-stream',
      kind: isImg ? 'image' : DOC_EXT_RE.test(file.name || '') ? 'document' : 'file',
      size: file.size,
      status: 'ready',
      width: 0,
      height: 0,
      previewUrl: isImg ? blobUrl : '',
      downloadUrl: blobUrl,
      createdAt: new Date().toISOString(),
    };
  }

  const init = await api.request('/api/plans/files/init', {
    method: 'POST',
    body: {
      name: file.name || 'attachment.bin',
      size: file.size,
      mime: file.type || 'application/octet-stream',
    },
    signal,
  });

  const fileId = init.file.id;
  const chunkSize = Math.max(256 * 1024, Number(init.chunkSize) || 4 * 1024 * 1024);
  let offset = 0;

  try {
    while (offset < file.size) {
      const slice = file.slice(offset, Math.min(file.size, offset + chunkSize));
      const res = await api.request(`/api/plans/files/${fileId}/chunk?offset=${offset}`, {
        method: 'POST',
        binary: slice,
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
        timeoutMs: 60000,
      });
      offset = Number(res.uploadedBytes) || (offset + slice.size);
      onProgress(Math.min(99, Math.round((offset / file.size) * 100)));
    }
    const completed = await api.request(`/api/plans/files/${fileId}/complete`, {
      method: 'POST',
      body: {},
      signal,
    });
    onProgress(100);
    return completed.file;
  } catch (error) {
    // 上传中断或失败时静默清理服务端残片草稿
    void api.request(`/api/plans/files/${fileId}`, { method: 'DELETE', body: {} }).catch(() => {});
    throw error;
  }
}

export async function deletePlanDraftFile(id, { demo = false } = {}) {
  if (demo || !id) return;
  try {
    await api.request(`/api/plans/files/${id}`, { method: 'DELETE', body: {} });
  } catch { /* ignore cleanup failure */ }
}
