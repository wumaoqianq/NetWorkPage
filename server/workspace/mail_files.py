"""通信箱任意类型文件附件：支持最大 2.5GiB 分片流式上传、Range 断点续传下载与 24 小时过期自动清理。"""
import os
import re
import shutil
import uuid
from datetime import timedelta
from pathlib import Path
from urllib.parse import quote

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import StreamingHttpResponse
from django.utils import timezone

from workspace.http import ApiError, api, body
from workspace.models import MailFileAttachment

DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB，兼容 6m/12m Nginx client_max_body_size
STREAM_BLOCK_SIZE = 256 * 1024
MAX_FILES_PER_MAIL = 10
MIN_DISK_HEADROOM_BYTES = 256 * 1024 * 1024
DRAFT_UPLOADING_TTL_HOURS = 6
DRAFT_READY_TTL_HOURS = 4
RANGE_RE = re.compile(r'^bytes=(\d*)-(\d*)$')


def cache_root():
    root = Path(getattr(settings, 'MAIL_ATTACHMENT_CACHE_DIR', Path(settings.DATA_DIR) / 'mail_cache'))
    root.mkdir(parents=True, exist_ok=True)
    return root


def cache_file_path(storage_key):
    root = cache_root().resolve()
    path = (root / storage_key).resolve()
    if not storage_key or '/' in storage_key or '\\' in storage_key or '..' in storage_key or not path.is_relative_to(root):
        raise ApiError('附件存储路径无效', 'invalid_attachment_path', 400)
    return path


def clean_filename(raw):
    value = str(raw or '').replace('\\', '/').split('/')[-1]
    value = ''.join(ch for ch in value if ord(ch) >= 32 and ch not in '<>:"|?*').strip()
    if not value or value in ('.', '..'):
        return 'attachment.bin'
    if len(value) > 200:
        stem, dot, ext = value.rpartition('.')
        if dot and len(ext) <= 20:
            value = f'{stem[:200 - len(ext) - 1]}.{ext}'
        else:
            value = value[:200]
    return value


def ttl_hours():
    return max(1, int(getattr(settings, 'MAIL_ATTACHMENT_TTL_HOURS', 24)))


def max_bytes():
    return max(1024, int(getattr(settings, 'MAIL_ATTACHMENT_MAX_BYTES', int(2.5 * 1024 * 1024 * 1024))))


def chunk_max_bytes():
    return max(64 * 1024, int(getattr(settings, 'MAIL_ATTACHMENT_CHUNK_MAX_BYTES', 5 * 1024 * 1024)))


def is_attachment_available(att, now=None):
    now = now or timezone.now()
    if att.status != 'ready' or att.cleaned_at is not None or att.expires_at <= now:
        return False
    try:
        return cache_file_path(att.storage_key).is_file()
    except ApiError:
        return False


def file_dto(att, now=None):
    now = now or timezone.now()
    available = is_attachment_available(att, now)
    remaining = max(0, int((att.expires_at - now).total_seconds())) if available else 0
    return {
        'id': str(att.pk),
        'name': att.original_name,
        'mime': att.mime,
        'size': att.size,
        'uploadedBytes': att.uploaded_bytes,
        'status': 'expired' if (att.status == 'ready' and not available) else att.status,
        'expired': not available and att.status != 'uploading',
        'expiresAt': att.expires_at.isoformat(),
        'remainingSeconds': remaining,
        'downloadUrl': f'/api/mail/files/{att.pk}/download' if available else '',
    }


def _unlink_attachment_file(att):
    try:
        cache_file_path(att.storage_key).unlink(missing_ok=True)
    except (OSError, ApiError):
        pass


def purge_mail_attachments(mail):
    """信件被双方删除或投递失败时，立刻清理关联文件释放磁盘缓存。"""
    for att in MailFileAttachment.objects.filter(mail=mail):
        _unlink_attachment_file(att)


def cleanup_expired_mail_files(now=None):
    """清理超过 24 小时缓存期的信件附件、未发送的过期草稿，以及磁盘上的孤儿缓存文件。"""
    now = now or timezone.now()
    cleaned_files = 0
    cleaned_bytes = 0

    # 1. 已发送但超过 24 小时缓存期的附件：删除磁盘文件并标记 expired（保留信件中的元数据提示已过期）
    expired_qs = MailFileAttachment.objects.filter(
        mail__isnull=False, cleaned_at__isnull=True, expires_at__lte=now,
    )
    for att in expired_qs.iterator(chunk_size=100):
        try:
            p = cache_file_path(att.storage_key)
            if p.is_file():
                cleaned_bytes += p.stat().st_size
                p.unlink(missing_ok=True)
                cleaned_files += 1
        except (OSError, ApiError):
            pass
        att.status = 'expired'
        att.cleaned_at = now
        att.save(update_fields=['status', 'cleaned_at'])

    # 2. 未关联信件的废弃草稿（上传中断超 6 小时，或上传完毕未发送超 4 小时，或已过期）
    abandoned_uploading = MailFileAttachment.objects.filter(
        mail__isnull=True, status='uploading', created_at__lte=now - timedelta(hours=DRAFT_UPLOADING_TTL_HOURS),
    )
    abandoned_ready = MailFileAttachment.objects.filter(
        mail__isnull=True, status='ready', created_at__lte=now - timedelta(hours=DRAFT_READY_TTL_HOURS),
    )
    abandoned_expired = MailFileAttachment.objects.filter(
        mail__isnull=True, expires_at__lte=now,
    )
    for qs in (abandoned_uploading, abandoned_ready, abandoned_expired):
        for att in list(qs[:200]):
            try:
                p = cache_file_path(att.storage_key)
                if p.is_file():
                    cleaned_bytes += p.stat().st_size
                    p.unlink(missing_ok=True)
                    cleaned_files += 1
            except (OSError, ApiError):
                pass
            att.delete()

    # 3. 扫盘清理无数据库引用的孤儿缓存文件（例如信件被删除后遗留的文件）
    root = cache_root()
    active_keys = set(
        MailFileAttachment.objects.filter(cleaned_at__isnull=True).values_list('storage_key', flat=True)
    )
    for path in root.iterdir():
        if not path.is_file() or path.is_symlink() or path.name.startswith('.'):
            continue
        if path.name not in active_keys:
            try:
                cleaned_bytes += path.stat().st_size
                path.unlink(missing_ok=True)
                cleaned_files += 1
            except OSError:
                pass

    return {'cleanedFiles': cleaned_files, 'cleanedBytes': cleaned_bytes}


def maybe_cleanup_expired_mail_files():
    """节流触发懒清理（每 10 分钟最多执行一次），确保即使未配 systemd 定时任务也会自动过期清理。"""
    try:
        if cache.add('mail_file_gc_throttle', 1, 600):
            cleanup_expired_mail_files()
    except Exception:
        pass


def _get_owned_draft(user, pk):
    try:
        att = MailFileAttachment.objects.filter(pk=pk, uploader=user).first()
    except (ValidationError, ValueError):
        att = None
    if not att:
        raise ApiError('附件不存在', 'not_found', 404)
    return att


@api(['POST'], rate=60)
def file_init(request):
    maybe_cleanup_expired_mail_files()
    data = body(request)
    name = clean_filename(data.get('name', ''))
    raw_size = data.get('size')
    if type(raw_size) is not int or raw_size < 1:
        raise ApiError('文件大小必须大于 0 字节')
    limit = max_bytes()
    if raw_size > limit:
        raise ApiError(f'单个附件不能超过 {limit / (1024 ** 3):.1f} GB', 'file_too_large', 413)
    mime = str(data.get('mime') or 'application/octet-stream').strip()[:120] or 'application/octet-stream'

    root = cache_root()
    try:
        free = shutil.disk_usage(root).free
    except OSError:
        free = raw_size + MIN_DISK_HEADROOM_BYTES
    if free < raw_size + MIN_DISK_HEADROOM_BYTES:
        # 磁盘紧张时主动先跑一次过期清理再复检
        cleanup_expired_mail_files()
        free = shutil.disk_usage(root).free
        if free < raw_size + MIN_DISK_HEADROOM_BYTES:
            raise ApiError('服务器临时缓存磁盘空间不足，请稍后重试或联系管理员清理', 'insufficient_storage', 507)

    file_id = uuid.uuid4()
    storage_key = f'{file_id.hex}.bin'
    target = cache_file_path(storage_key)
    target.write_bytes(b'')
    expires_at = timezone.now() + timedelta(hours=ttl_hours())
    att = MailFileAttachment.objects.create(
        id=file_id,
        uploader=request.user,
        original_name=name,
        mime=mime,
        size=raw_size,
        uploaded_bytes=0,
        storage_key=storage_key,
        status='uploading',
        expires_at=expires_at,
    )
    return {
        'file': file_dto(att),
        'chunkSize': min(DEFAULT_CHUNK_SIZE, chunk_max_bytes()),
        'maxBytes': limit,
        'ttlHours': ttl_hours(),
    }


@api(['POST'])
def file_chunk(request, pk):
    try:
        offset = int(request.GET.get('offset', '0'))
    except ValueError:
        raise ApiError('分片偏移量无效')
    if offset < 0:
        raise ApiError('分片偏移量无效')
    raw = request.body
    if not raw:
        raise ApiError('分片内容为空')
    if len(raw) > chunk_max_bytes():
        raise ApiError('单个分片超过大小限制', 'chunk_too_large', 413)

    with transaction.atomic():
        att = _get_owned_draft(request.user, pk)
        if att.mail_id is not None or att.status != 'uploading':
            raise ApiError('该附件当前状态不允许继续上传', 'invalid_state', 409)
        if offset + len(raw) > att.size:
            raise ApiError('上传字节超出声明的文件大小', 'size_mismatch', 400)
        # 幂等重试保护：如果该分片已写入过则直接返回当前进度
        if offset < att.uploaded_bytes:
            if offset + len(raw) <= att.uploaded_bytes:
                return {'id': str(att.pk), 'uploadedBytes': att.uploaded_bytes, 'size': att.size, 'done': att.uploaded_bytes == att.size}
            raise ApiError('分片偏移量不连续，请重新上传', 'offset_mismatch', 409)
        if offset != att.uploaded_bytes:
            raise ApiError('分片偏移量不连续，请重新上传', 'offset_mismatch', 409)

        path = cache_file_path(att.storage_key)
        with path.open('r+b') as handle:
            handle.seek(offset)
            handle.write(raw)
        att.uploaded_bytes = offset + len(raw)
        att.save(update_fields=['uploaded_bytes'])
    return {'id': str(att.pk), 'uploadedBytes': att.uploaded_bytes, 'size': att.size, 'done': att.uploaded_bytes == att.size}


@api(['POST'], rate=60)
def file_complete(request, pk):
    with transaction.atomic():
        att = _get_owned_draft(request.user, pk)
        if att.mail_id is not None:
            return {'file': file_dto(att)}
        if att.status == 'ready':
            return {'file': file_dto(att)}
        if att.status != 'uploading':
            raise ApiError('附件状态异常，请重新上传', 'invalid_state', 409)
        path = cache_file_path(att.storage_key)
        actual_size = path.stat().st_size if path.is_file() else -1
        if att.uploaded_bytes != att.size or actual_size != att.size:
            raise ApiError('文件尚未上传完整，无法完成', 'incomplete_upload', 400)
        att.status = 'ready'
        att.expires_at = timezone.now() + timedelta(hours=ttl_hours())
        att.save(update_fields=['status', 'expires_at'])
    return {'file': file_dto(att)}


@api(['DELETE'], rate=60)
def file_delete(request, pk):
    with transaction.atomic():
        att = _get_owned_draft(request.user, pk)
        if att.mail_id is not None:
            raise ApiError('已随信件发出的附件不可单独删除', 'forbidden', 403)
        _unlink_attachment_file(att)
        att.delete()
    return {'deleted': True}


def _stream_slice(path, start, length):
    remaining = length
    with path.open('rb') as handle:
        handle.seek(start)
        while remaining > 0:
            chunk = handle.read(min(STREAM_BLOCK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


@api(['GET'], rate=120)
def file_download(request, pk):
    try:
        att = MailFileAttachment.objects.select_related('mail').filter(pk=pk).first()
    except (ValidationError, ValueError):
        att = None
    if not att:
        raise ApiError('附件不存在', 'not_found', 404)

    if att.mail_id is not None:
        from workspace.social import _get_mail_for_user
        _get_mail_for_user(request.user, att.mail_id)
    elif att.uploader_id != request.user.pk:
        raise ApiError('附件不存在', 'not_found', 404)

    now = timezone.now()
    if not is_attachment_available(att, now):
        if att.cleaned_at is None and att.expires_at <= now:
            _unlink_attachment_file(att)
            att.status = 'expired'
            att.cleaned_at = now
            att.save(update_fields=['status', 'cleaned_at'])
        raise ApiError(f'该附件已超过 {ttl_hours()} 小时服务器缓存期并被自动清理', 'attachment_expired', 410)

    path = cache_file_path(att.storage_key)
    total_size = path.stat().st_size
    start, end = 0, total_size - 1
    status_code = 200
    range_header = request.headers.get('Range', '').strip()
    if range_header:
        match = RANGE_RE.match(range_header)
        if not match:
            raise ApiError('Range 请求头格式不正确', 'range_not_satisfiable', 416)
        raw_start, raw_end = match.group(1), match.group(2)
        if raw_start == '' and raw_end == '':
            raise ApiError('Range 范围无效', 'range_not_satisfiable', 416)
        if raw_start == '':
            suffix = int(raw_end)
            if suffix <= 0:
                raise ApiError('Range 范围无效', 'range_not_satisfiable', 416)
            start = max(0, total_size - suffix)
            end = total_size - 1
        else:
            start = int(raw_start)
            end = int(raw_end) if raw_end else total_size - 1
            if start >= total_size or end < start:
                raise ApiError('Range 超出文件范围', 'range_not_satisfiable', 416)
            end = min(end, total_size - 1)
        status_code = 206

    length = end - start + 1
    response = StreamingHttpResponse(
        _stream_slice(path, start, length),
        status=status_code,
        content_type='application/octet-stream',
    )
    ascii_fallback = ''.join(ch if 32 <= ord(ch) < 127 and ch not in '"\\;' else '_' for ch in att.original_name) or 'attachment.bin'
    response['Content-Disposition'] = f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(att.original_name)}'
    response['Content-Length'] = str(length)
    response['Accept-Ranges'] = 'bytes'
    if status_code == 206:
        response['Content-Range'] = f'bytes {start}-{end}/{total_size}'
    response['Cache-Control'] = 'private, no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
