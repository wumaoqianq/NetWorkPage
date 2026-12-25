import { useEffect } from 'react';
import {
  DownloadSimple, File, FileArchive, FileDoc, FileImage, FilePdf, FileText, FileXls, Paperclip, X,
} from '@phosphor-icons/react';
import { fileExt, formatFileSize, isImageAttachment } from '../plan-files.js';

export function AttachmentFileIcon({ att, size = 15 }) {
  if (isImageAttachment(att)) return <FileImage size={size} weight="duotone" />;
  const ext = fileExt(att?.name);
  if (ext === 'pdf') return <FilePdf size={size} weight="duotone" />;
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext)) return <FileDoc size={size} weight="duotone" />;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return <FileXls size={size} weight="duotone" />;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return <FileArchive size={size} weight="duotone" />;
  if (['txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'xml', 'log'].includes(ext)) return <FileText size={size} weight="duotone" />;
  return <File size={size} weight="duotone" />;
}

export function PlanAttachmentStrip({ attachments = [], compact = false, onPreviewImage }) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const images = attachments.filter(isImageAttachment);
  const files = attachments.filter(att => !isImageAttachment(att));
  const maxThumbs = compact ? 3 : 4;
  const shownImages = images.slice(0, maxThumbs);
  const extraImages = Math.max(0, images.length - shownImages.length);

  return (
    <div className={`plan-att-strip ${compact ? 'is-compact' : ''}`}>
      {shownImages.length > 0 && (
        <div className="plan-att-thumbs">
          {shownImages.map((img, idx) => (
            <button
              key={img.id}
              type="button"
              className="plan-att-thumb-btn"
              title={`预览图片：${img.name}（${formatFileSize(img.size)}）`}
              onClick={() => onPreviewImage?.(img)}
            >
              <img src={img.previewUrl} alt={img.name} loading="lazy" />
              {extraImages > 0 && idx === shownImages.length - 1 && (
                <span className="plan-att-thumb-more">+{extraImages}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {files.length > 0 && (
        <div className="plan-att-files">
          {files.slice(0, compact ? 2 : 6).map(file => (
            <a
              key={file.id}
              className="plan-att-file-chip"
              href={file.downloadUrl}
              download={file.name}
              title={`下载附件：${file.name}（${formatFileSize(file.size)}）`}
              onClick={e => e.stopPropagation()}
            >
              <AttachmentFileIcon att={file} size={compact ? 13 : 14} />
              <span className="plan-att-file-name">{file.name}</span>
              <span className="plan-att-file-size">{formatFileSize(file.size)}</span>
              <DownloadSimple size={12} className="plan-att-dl-icon" />
            </a>
          ))}
          {compact && files.length > 2 && (
            <span className="plan-att-more-pill">
              <Paperclip size={11} />+{files.length - 2}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function PlanImageLightbox({ image, onClose }) {
  useEffect(() => {
    if (!image) return undefined;
    const onKey = event => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, onClose]);

  if (!image) return null;
  return (
    <div className="plan-lightbox-backdrop" role="dialog" aria-modal="true" aria-label={image.name} onClick={onClose}>
      <div className="plan-lightbox-shell" onClick={e => e.stopPropagation()}>
        <div className="plan-lightbox-head">
          <div className="plan-lightbox-title">
            <FileImage size={16} weight="duotone" />
            <strong>{image.name}</strong>
            <span>{formatFileSize(image.size)}{image.width ? ` · ${image.width}×${image.height}` : ''}</span>
          </div>
          <div className="plan-lightbox-actions">
            <a className="secondary-button small-btn" href={image.downloadUrl} download={image.name}>
              <DownloadSimple size={14} />下载原图
            </a>
            <button type="button" className="icon-button" aria-label="关闭预览" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="plan-lightbox-stage">
          <img src={image.previewUrl} alt={image.name} />
        </div>
      </div>
    </div>
  );
}
