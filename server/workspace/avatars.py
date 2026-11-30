"""账号头像上传、裁剪压缩（256×256 WebP）、移除与同源读取。"""
import io
import os
import shutil
import tempfile
import uuid
from pathlib import Path

from django.conf import settings
from django.http import FileResponse
from django.utils import timezone
from PIL import Image, ImageOps, UnidentifiedImageError

from workspace.http import ApiError, api, user_dto
from workspace.library import defaults
from workspace.models import UserWorkspace

MAX_AVATAR_BYTES = 5 * 1024 * 1024
MAX_AVATAR_PIXELS = 4096 * 4096
AVATAR_SIZE = (256, 256)
ALLOWED_FORMATS = {'PNG', 'JPEG', 'WEBP', 'GIF'}


def _avatars_root():
    return (Path(settings.MEDIA_ROOT) / 'avatars').resolve()


def _safe_avatar_file(rel_path):
    if not rel_path or not isinstance(rel_path, str):
        return None
    root = Path(settings.MEDIA_ROOT).resolve()
    avatars = _avatars_root()
    candidate = (root / rel_path).resolve()
    if not candidate.is_relative_to(avatars):
        return None
    return candidate


def delete_user_avatar_files(user_id):
    folder = (_avatars_root() / str(user_id)).resolve()
    if folder.is_relative_to(_avatars_root()) and folder.is_dir():
        shutil.rmtree(folder, ignore_errors=True)


def _process_avatar_bytes(raw):
    if not raw:
        raise ApiError('请选择头像图片文件', 'avatar_missing', 400)
    if len(raw) > MAX_AVATAR_BYTES:
        raise ApiError('头像文件不能超过 5 MB', 'avatar_too_large', 413)
    prev_max = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = MAX_AVATAR_PIXELS
    try:
        with Image.open(io.BytesIO(raw)) as img:
            fmt = (img.format or '').upper()
            if fmt not in ALLOWED_FORMATS:
                raise ApiError('仅支持 PNG、JPG、WebP 或 GIF 图片格式', 'avatar_unsupported', 400)
            if img.width * img.height > MAX_AVATAR_PIXELS:
                raise ApiError('图片分辨率过大，请换一张尺寸更小的图片', 'avatar_too_large', 400)
            img = ImageOps.exif_transpose(img)
            if getattr(img, 'is_animated', False):
                img.seek(0)
            mode = 'RGBA' if img.mode in ('RGBA', 'LA', 'P') else 'RGB'
            converted = img.convert(mode)
            fitted = ImageOps.fit(converted, AVATAR_SIZE, method=Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            fitted.save(buf, format='WEBP', quality=86, method=4)
            return buf.getvalue()
    except ApiError:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
        raise ApiError('无法解析该图片文件，请上传有效的 PNG/JPG/WebP/GIF 图片', 'avatar_invalid', 400)
    finally:
        Image.MAX_IMAGE_PIXELS = prev_max


@api(['POST', 'DELETE'], rate=20)
def avatar_manage(request):
    ws = defaults(request.user)
    if request.method == 'DELETE':
        old = _safe_avatar_file(ws.avatar_path)
        ws.avatar_path = ''
        ws.avatar_updated_at = None
        ws.save(update_fields=['avatar_path', 'avatar_updated_at'])
        if old and old.is_file():
            old.unlink(missing_ok=True)
        if hasattr(request.user, '_cached_workspace_profile'):
            delattr(request.user, '_cached_workspace_profile')
        return {'user': user_dto(request.user)}

    upload = request.FILES.get('file')
    if upload is None:
        raise ApiError('请选择要上传的头像图片', 'avatar_missing', 400)
    if upload.size > MAX_AVATAR_BYTES:
        raise ApiError('头像文件不能超过 5 MB', 'avatar_too_large', 413)
    raw = upload.read(MAX_AVATAR_BYTES + 1)
    webp_bytes = _process_avatar_bytes(raw)

    user_dir = _avatars_root() / str(request.user.pk)
    user_dir.mkdir(parents=True, exist_ok=True)
    filename = f'{uuid.uuid4().hex}.webp'
    rel_key = f'avatars/{request.user.pk}/{filename}'
    target = (Path(settings.MEDIA_ROOT).resolve() / rel_key).resolve()
    if not target.is_relative_to(user_dir.resolve()):
        raise ApiError('头像存储路径无效', 'avatar_invalid', 400)

    with tempfile.NamedTemporaryFile(dir=user_dir, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        tmp.write(webp_bytes)
        tmp.flush()
        os.fsync(tmp.fileno())
    try:
        tmp_path.chmod(0o644)
        os.replace(tmp_path, target)
    finally:
        tmp_path.unlink(missing_ok=True)

    old = _safe_avatar_file(ws.avatar_path)
    ws.avatar_path = rel_key
    ws.avatar_updated_at = timezone.now()
    ws.save(update_fields=['avatar_path', 'avatar_updated_at'])
    if old and old != target and old.is_file():
        old.unlink(missing_ok=True)
    if hasattr(request.user, '_cached_workspace_profile'):
        delattr(request.user, '_cached_workspace_profile')
    return {'user': user_dto(request.user)}


@api(['GET'])
def avatar_image(request, pk):
    ws = UserWorkspace.objects.filter(owner_id=pk).only('avatar_path').first()
    if not ws or not ws.avatar_path:
        raise ApiError('头像不存在', 'not_found', 404)
    path = _safe_avatar_file(ws.avatar_path)
    if not path or not path.is_file():
        raise ApiError('头像不存在', 'not_found', 404)
    response = FileResponse(path.open('rb'), content_type='image/webp')
    response['Cache-Control'] = 'private, max-age=86400'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
