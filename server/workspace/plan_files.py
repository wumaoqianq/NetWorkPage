"""计划内容附件：支持图片、文档与小文件（单文件上限 10MB），分片上传兼容 6m/12m Nginx，严格按 owner 隔离。"""
import mimetypes
import shutil
import uuid
from datetime import timedelta
from pathlib import Path
from urllib.parse import quote

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum
from django.http import StreamingHttpResponse
from django.utils import timezone
from PIL import Image, UnidentifiedImageError

from workspace.http import ApiError, api, body
from workspace.mail_files import clean_filename
from workspace.models import Plan, PlanAttachment

DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB，兼容 6m/12m Nginx client_max_body_size
STREAM_BLOCK_SIZE = 256 * 1024
MAX_ATTACHMENTS_PER_PLAN = 10
MIN_DISK_HEADROOM_BYTES = 128 * 1024 * 1024
DRAFT_TTL_HOURS = 6
SAFE_IMAGE_FORMATS = {'JPEG': 'image/jpeg', 'PNG': 'image/png', 'WEBP': 'image/webp', 'GIF': 'image/gif'}
SAFE_INLINE_MIMES = set(SAFE_IMAGE_FORMATS.values())
DOCUMENT_EXTS = {
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
    '.txt', '.md', '.markdown', '.csv', '.rtf', '.odt', '.ods', '.odp', '.json', '.xml', '.yaml', '.yml',
}


def storage_root():
    root = Path(getattr(settings, 'PLAN_ATTACHMENT_DIR', Path(settings.DATA_DIR) / 'plan_files'))
    root.mkdir(parents=True, exist_ok=True)
    return root


def attachment_path(storage_key):
    root = storage_root().resolve()
    key = str(storage_key or '')
    path = (root / key).resolve()
    if not key or Path(key).is_absolute() or '..' in Path(key).parts or not path.is_relative_to(root):
        raise ApiError('计划附件存储路径无效', 'invalid_attachment_path', 400)
    return path


def max_bytes():
    return max(1024, int(getattr(settings, 'PLAN_ATTACHMENT_MAX_BYTES', 10 * 1024 * 1024)))


def chunk_max_bytes():
    return max(64 * 1024, int(getattr(settings, 'PLAN_ATTACHMENT_CHUNK_MAX_BYTES', 5 * 1024 * 1024)))


def quota_bytes():
    return max(max_bytes(), int(getattr(settings, 'PLAN_ATTACHMENT_QUOTA_BYTES', 200 * 1024 * 1024)))


def quota_used(user):
    return int(PlanAttachment.objects.filter(owner=user).aggregate(total=Sum('size', default=0))['total'] or 0)


def _unlink_file(storage_key):
    try:
        attachment_path(storage_key).unlink(missing_ok=True)
    except (OSError, ApiError):
        pass


def purge_plan_attachments(plan):
    """删除计划前清理其关联的磁盘附件文件。"""
    for att in PlanAttachment.objects.filter(plan=plan):
        _unlink_file(att.storage_key)


def plan_file_dto(att):
    is_image = att.kind == 'image' and att.mime in SAFE_INLINE_MIMES
    base_url = f'/api/plans/files/{att.pk}/content'
    return {
        'id': str(att.pk),
        'planId': str(att.plan_id) if att.plan_id else None,
        'name': att.original_name,
        'mime': att.mime,
        'kind': att.kind,
        'size': att.size,
        'uploadedBytes': att.uploaded_bytes,
        'status': att.status,
        'width': att.width,
        'height': att.height,
        'previewUrl': f'{base_url}?inline=1' if (att.status == 'ready' and is_image) else '',
        'downloadUrl': base_url if att.status == 'ready' else '',
        'createdAt': att.created_at.isoformat(),
    }


def _detect_kind_and_dimensions(path, name, declared_mime):
    """通过真实文件头探测安全位图图片，杜绝 SVG/HTML 伪装成图片内联渲染。"""
    try:
        with Image.open(path) as img:
            fmt = (img.format or '').upper()
            if fmt in SAFE_IMAGE_FORMATS and min(img.size) >= 1 and img.width * img.height <= 40_000_000:
                width, height = img.size
                img.verify()
                return 'image', SAFE_IMAGE_FORMATS[fmt], width, height
    except (OSError, ValueError, SyntaxError, UnidentifiedImageError, Image.DecompressionBombError):
        pass

    ext = Path(name).suffix.lower()
    guessed, _ = mimetypes.guess_type(name)
    mime = (declared_mime or guessed or 'application/octet-stream').strip()[:120] or 'application/octet-stream'
    if mime in SAFE_INLINE_MIMES:
        mime = 'application/octet-stream'
    if ext in DOCUMENT_EXTS or mime.startswith('text/') or mime == 'application/pdf':
        return 'document', mime, 0, 0
    return 'file', mime, 0, 0


def cleanup_abandoned_drafts(now=None):
    now = now or timezone.now()
    cutoff = now - timedelta(hours=DRAFT_TTL_HOURS)
    stale = list(PlanAttachment.objects.filter(plan__isnull=True, created_at__lte=cutoff)[:200])
    cleaned = 0
    for att in stale:
        _unlink_file(att.storage_key)
        att.delete()
        cleaned += 1
    return cleaned


def maybe_cleanup_drafts():
    try:
        if cache.add('plan_file_gc_throttle', 1, 600):
            cleanup_abandoned_drafts()
    except Exception:
        pass


def _get_owned_attachment(user, pk):
    try:
        att = PlanAttachment.objects.filter(pk=pk, owner=user).first()
    except (ValidationError, ValueError):
        att = None
    if not att:
        raise ApiError('计划附件不存在', 'not_found', 404)
    return att


def sync_plan_attachments(user, plan, raw_ids):
    """严格校验并同步计划绑定的附件列表；移除的旧附件立即从磁盘和数据库清理。"""
    if raw_ids is None:
        return
    if not isinstance(raw_ids, list) or len(raw_ids) > MAX_ATTACHMENTS_PER_PLAN:
        raise ApiError(f'单条计划最多添加 {MAX_ATTACHMENTS_PER_PLAN} 个附件')
    parsed = []
    for raw in raw_ids:
        if not isinstance(raw, str):
            raise ApiError('附件 ID 格式不正确')
        try:
            parsed.append(uuid.UUID(raw))
        except ValueError:
            raise ApiError('附件 ID 无效')
    unique_ids = list(dict.fromkeys(parsed))

    existing = {att.pk: att for att in PlanAttachment.objects.filter(owner=user, plan=plan)}
    target_set = set(unique_ids)

    # 校验新增附件归属当前账号、已上传完成，且未被其他计划占用
    to_bind = [uid for uid in unique_ids if uid not in existing]
    if to_bind:
        candidates = list(PlanAttachment.objects.select_for_update().filter(
            owner=user, pk__in=to_bind, status='ready', plan__isnull=True,
        ))
        if len(candidates) != len(to_bind):
            raise ApiError('部分附件不存在、尚未上传完成或不属于当前账号')
        PlanAttachment.objects.filter(pk__in=to_bind).update(plan=plan)

    # 删除已从该计划移除的旧附件
    to_remove = [att for uid, att in existing.items() if uid not in target_set]
    for att in to_remove:
        _unlink_file(att.storage_key)
        att.delete()


@api(['POST'], rate=120)
def file_init(request):
    maybe_cleanup_drafts()
    data = body(request)
    name = clean_filename(data.get('name', ''))
    raw_size = data.get('size')
    if type(raw_size) is not int or raw_size < 1:
        raise ApiError('文件大小必须大于 0 字节')
    limit = max_bytes()
    if raw_size > limit:
        raise ApiError(f'单个附件不能超过 {limit // (1024 * 1024)} MB', 'file_too_large', 413)
    mime = str(data.get('mime') or 'application/octet-stream').strip()[:120] or 'application/octet-stream'

    plan = None
    raw_plan_id = data.get('planId')
    if raw_plan_id:
        try:
            plan = Plan.objects.filter(pk=raw_plan_id, owner=request.user).first()
        except (ValidationError, ValueError):
            plan = None
        if not plan:
            raise ApiError('关联计划不存在', 'not_found', 404)
        if PlanAttachment.objects.filter(owner=request.user, plan=plan).count() >= MAX_ATTACHMENTS_PER_PLAN:
            raise ApiError(f'单条计划最多添加 {MAX_ATTACHMENTS_PER_PLAN} 个附件', 'attachment_limit', 409)

    if quota_used(request.user) + raw_size > quota_bytes():
        raise ApiError('当前账号的计划附件总空间已满，请清理旧计划附件后再上传', 'quota_exceeded', 413)

    root = storage_root()
    try:
        free = shutil.disk_usage(root).free
    except OSError:
        free = raw_size + MIN_DISK_HEADROOM_BYTES
    if free < raw_size + MIN_DISK_HEADROOM_BYTES:
        cleanup_abandoned_drafts()
        free = shutil.disk_usage(root).free
        if free < raw_size + MIN_DISK_HEADROOM_BYTES:
            raise ApiError('服务器磁盘空间不足，请稍后重试', 'insufficient_storage', 507)

    file_id = uuid.uuid4()
    storage_key = f'{request.user.pk}/{file_id.hex}.bin'
    target = attachment_path(storage_key)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b'')
    att = PlanAttachment.objects.create(
        id=file_id,
        owner=request.user,
        plan=plan,
        original_name=name,
        mime=mime,
        kind='file',
        size=raw_size,
        uploaded_bytes=0,
        storage_key=storage_key,
        status='uploading',
    )
    return {
        'file': plan_file_dto(att),
        'chunkSize': min(DEFAULT_CHUNK_SIZE, chunk_max_bytes()),
        'maxBytes': limit,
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
        att = _get_owned_attachment(request.user, pk)
        if att.status != 'uploading':
            raise ApiError('该附件当前状态不允许继续上传', 'invalid_state', 409)
        if offset + len(raw) > att.size:
            raise ApiError('上传字节超出声明的文件大小', 'size_mismatch', 400)
        if offset < att.uploaded_bytes:
            if offset + len(raw) <= att.uploaded_bytes:
                return {'id': str(att.pk), 'uploadedBytes': att.uploaded_bytes, 'size': att.size, 'done': att.uploaded_bytes == att.size}
            raise ApiError('分片偏移量不连续，请重新上传', 'offset_mismatch', 409)
        if offset != att.uploaded_bytes:
            raise ApiError('分片偏移量不连续，请重新上传', 'offset_mismatch', 409)

        path = attachment_path(att.storage_key)
        with path.open('r+b') as handle:
            handle.seek(offset)
            handle.write(raw)
        att.uploaded_bytes = offset + len(raw)
        att.save(update_fields=['uploaded_bytes'])
    return {'id': str(att.pk), 'uploadedBytes': att.uploaded_bytes, 'size': att.size, 'done': att.uploaded_bytes == att.size}


@api(['POST'], rate=120)
def file_complete(request, pk):
    with transaction.atomic():
        att = _get_owned_attachment(request.user, pk)
        if att.status == 'ready':
            return {'file': plan_file_dto(att)}
        if att.status != 'uploading':
            raise ApiError('附件状态异常，请重新上传', 'invalid_state', 409)
        path = attachment_path(att.storage_key)
        actual_size = path.stat().st_size if path.is_file() else -1
        if att.uploaded_bytes != att.size or actual_size != att.size:
            raise ApiError('文件尚未上传完整，无法完成', 'incomplete_upload', 400)
        kind, safe_mime, width, height = _detect_kind_and_dimensions(path, att.original_name, att.mime)
        att.kind = kind
        att.mime = safe_mime
        att.width = width
        att.height = height
        att.status = 'ready'
        att.save(update_fields=['kind', 'mime', 'width', 'height', 'status'])
    return {'file': plan_file_dto(att)}


@api(['DELETE'], rate=120)
def file_delete(request, pk):
    with transaction.atomic():
        att = _get_owned_attachment(request.user, pk)
        _unlink_file(att.storage_key)
        att.delete()
    return {'deleted': True, 'id': str(pk)}


def _stream_file(path):
    with path.open('rb') as handle:
        while True:
            chunk = handle.read(STREAM_BLOCK_SIZE)
            if not chunk:
                break
            yield chunk


@api(['GET'], rate=240)
def file_content(request, pk):
    att = _get_owned_attachment(request.user, pk)
    if att.status != 'ready':
        raise ApiError('附件尚未就绪', 'not_found', 404)
    path = attachment_path(att.storage_key)
    if not path.is_file():
        raise ApiError('附件文件不存在', 'not_found', 404)

    inline = request.GET.get('inline') == '1' and att.kind == 'image' and att.mime in SAFE_INLINE_MIMES
    content_type = att.mime if inline else 'application/octet-stream'
    response = StreamingHttpResponse(_stream_file(path), content_type=content_type)
    ascii_fallback = ''.join(ch if 32 <= ord(ch) < 127 and ch not in '"\\;' else '_' for ch in att.original_name) or 'attachment.bin'
    disposition = 'inline' if inline else 'attachment'
    response['Content-Disposition'] = f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(att.original_name)}'
    response['Content-Length'] = str(path.stat().st_size)
    response['X-Content-Type-Options'] = 'nosniff'
    if inline:
        response['Cache-Control'] = 'private, max-age=3600'
        response['Content-Security-Policy'] = "default-src 'none'; sandbox"
    else:
        response['Cache-Control'] = 'private, no-store'
    return response
