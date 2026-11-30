"""快照只有白名单公开字段；原资料失效时整份分享返回 404；受控输出站点 Logo 与截图预览。"""
import json
import secrets
from datetime import timedelta
from pathlib import Path
from urllib.parse import quote
from django.conf import settings
from django.db import transaction
from django.http import FileResponse
from django.utils import timezone
from workspace.http import api, body, owned, ApiError, digest
from workspace.media import media_path
from workspace.models import Site, Collection, SiteIconAsset, PreviewAsset
from enhancements.models import Share


def visible(site):
    return not site.payload.get('deleted') and not site.payload.get('archived')


def _public_origin(request):
    configured = (settings.PUBLIC_URL or '').strip().rstrip('/')
    return configured if configured else request.build_absolute_uri('/').rstrip('/')


def public_site(site, accounts):
    keys = ('name', 'description', 'purpose', 'aliases', 'tags', 'category', 'kind', 'icon')
    result = {key: site.payload.get(key) for key in keys}
    result['endpoints'] = [{key: entry.get(key, '') for key in ('id', 'label', 'url', 'scope')}
                           for entry in site.payload.get('endpoints', [])]
    if accounts:
        allowed = ('label', 'username', 'method', 'notes', 'endpointId', 'loginUrl')
        result['accounts'] = [{key: entry[key] for key in allowed if key in entry}
                              for entry in site.payload.get('accounts', [])]
    return result


def share_dto(share):
    return {'id': str(share.pk), 'title': share.snapshot['title'], 'kind': share.snapshot['kind'],
            'expiresAt': share.expires_at.isoformat(), 'revokedAt': share.revoked_at.isoformat() if share.revoked_at else None,
            'includeAccounts': share.include_accounts, 'createdAt': share.created_at.isoformat()}


@api(['GET', 'POST'], rate=30)
def shares(request):
    if request.method == 'GET':
        return {'shares': [share_dto(s) for s in Share.objects.filter(owner=request.user).order_by('-created_at')[:100]]}
    data = body(request)
    accounts = data.get('includeAccounts', False)
    if not isinstance(accounts, bool) or (accounts and data.get('confirmAccounts') is not True):
        raise ApiError('分享账号说明需要明确确认')
    days = data.get('expiresInDays', 7)
    if type(days) is not int or not 1 <= days <= 30:
        raise ApiError('有效期必须为 1 至 30 天')
    if bool(data.get('siteId')) == bool(data.get('collectionId')):
        raise ApiError('请选择一个网站或工作集')
    with transaction.atomic():
        collection = None
        if data.get('siteId'):
            site = owned(Site, request.user, data['siteId'])
            sites, title, kind = [site], site.payload['name'], 'site'
        else:
            collection = owned(Collection, request.user, data['collectionId'])
            sites = [s for s in Site.objects.filter(owner=request.user) if visible(s)
                     and str(collection.pk) in s.payload.get('collections', [])]
            title, kind = collection.name, 'collection'
        if not sites or any(not visible(s) for s in sites):
            raise ApiError('没有可以分享的网站')
        if len(sites) > 200:
            raise ApiError('一次最多分享 200 个网站')
        if Share.objects.filter(owner=request.user, revoked_at=None, expires_at__gt=timezone.now()).count() >= 100:
            raise ApiError('有效分享数量已达上限')
        snapshot = {'title': title, 'kind': kind, 'sites': [public_site(s, accounts) for s in sites]}
        if len(json.dumps(snapshot, ensure_ascii=False).encode('utf-8')) > 1024 * 1024:
            raise ApiError('分享快照超过 1 MiB，请减少工作集网站或账号说明')
        token = secrets.token_urlsafe(32)
        share = Share.objects.create(owner=request.user, token_hash=digest(token), collection=collection,
            snapshot=snapshot,
            source_ids=[str(s.pk) for s in sites], include_accounts=accounts,
            expires_at=timezone.now() + timedelta(days=days))
        from workspace.social import create_notification
        create_notification(
            request.user, 'share_created', '已创建外部限时分享',
            f'已为「{title}」生成外部只读分享链接（有效期 {days} 天，含 {len(sites)} 个网站）。',
        )
    return {**share_dto(share), 'token': token, 'url': _public_origin(request) + '/?share=' + token}


@api(['DELETE'])
def revoke(request, pk):
    share = owned(Share, request.user, pk)
    share.revoked_at = timezone.now()
    share.save(update_fields=['revoked_at'])
    from workspace.social import create_notification
    create_notification(
        request.user, 'share_revoked', '已撤销外部限时分享',
        f'已撤销「{share.snapshot.get("title", "分享链接")}」的外部访问链接。',
    )
    return {'revoked': True}


def _valid_public_share(token):
    share = Share.objects.filter(
        token_hash=digest(token), revoked_at=None, expires_at__gt=timezone.now(), owner__is_active=True,
    ).first()
    if not share:
        raise ApiError('分享不存在、已失效或已撤销', 'not_found', 404)
    sites = list(Site.objects.filter(owner=share.owner, pk__in=share.source_ids))
    valid = len(sites) == len(share.source_ids) and all(visible(s) for s in sites)
    valid = valid and (share.snapshot['kind'] != 'collection' or share.collection_id is not None)
    if not valid:
        raise ApiError('分享不存在、已失效或已撤销', 'not_found', 404)
    return share


@api(['GET'], public=True, rate=60)
def public_share(request, token):
    share = _valid_public_share(token)
    root = Path(settings.MEDIA_ROOT)
    source_ids = [str(sid) for sid in (share.source_ids or [])]
    icons = {}
    for icon in SiteIconAsset.objects.filter(owner=share.owner, site_id__in=source_ids):
        try:
            if media_path(root, icon.storage_key).is_file():
                icons[str(icon.site_id)] = icon
        except ApiError:
            pass
    previews = {}
    for prev in PreviewAsset.objects.filter(owner=share.owner, site_id__in=source_ids):
        try:
            if media_path(root, prev.storage_key).is_file() and media_path(root, prev.thumbnail_key).is_file():
                previews[str(prev.site_id)] = prev
        except ApiError:
            pass

    safe_token = quote(token, safe='')
    enriched_sites = []
    for idx, entry in enumerate(share.snapshot.get('sites', [])):
        sid = source_ids[idx] if idx < len(source_ids) else ''
        icon_asset = icons.get(sid)
        prev_asset = previews.get(sid)
        presentation = {
            'icon': {
                'present': True,
                'url': f'/api/enhancements/public/shares/{safe_token}/sites/{idx}/icon',
                'revision': icon_asset.revision,
            } if icon_asset else {'present': False},
            'preview': {
                'present': True,
                'thumbUrl': f'/api/enhancements/public/shares/{safe_token}/sites/{idx}/preview?variant=thumb',
                'fullUrl': f'/api/enhancements/public/shares/{safe_token}/sites/{idx}/preview?variant=full',
                'width': prev_asset.width,
                'height': prev_asset.height,
                'revision': prev_asset.revision,
            } if prev_asset else {'present': False},
        }
        enriched_sites.append({**entry, 'presentation': presentation})

    return {
        'title': share.snapshot['title'],
        'kind': share.snapshot['kind'],
        'sites': enriched_sites,
        'expiresAt': share.expires_at.isoformat(),
    }


@api(['GET'], public=True, rate=240)
def public_share_icon(request, token, index):
    share = _valid_public_share(token)
    source_ids = share.source_ids or []
    if index < 0 or index >= len(source_ids):
        raise ApiError('图标不存在', 'not_found', 404)
    asset = SiteIconAsset.objects.filter(owner=share.owner, site_id=source_ids[index]).first()
    if not asset:
        raise ApiError('图标不存在', 'not_found', 404)
    path = media_path(settings.MEDIA_ROOT, asset.storage_key)
    if not path.is_file():
        raise ApiError('图标文件不存在', 'not_found', 404)
    response = FileResponse(path.open('rb'), content_type=asset.mime or 'image/webp')
    response['Cache-Control'] = 'public, max-age=300'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api(['GET'], public=True, rate=240)
def public_share_preview(request, token, index):
    share = _valid_public_share(token)
    source_ids = share.source_ids or []
    if index < 0 or index >= len(source_ids):
        raise ApiError('截图不存在', 'not_found', 404)
    asset = PreviewAsset.objects.filter(owner=share.owner, site_id=source_ids[index]).first()
    if not asset:
        raise ApiError('截图不存在', 'not_found', 404)
    variant = request.GET.get('variant', 'thumb')
    key = asset.storage_key if variant == 'full' else asset.thumbnail_key
    path = media_path(settings.MEDIA_ROOT, key)
    if not path.is_file():
        raise ApiError('截图文件不存在', 'not_found', 404)
    response = FileResponse(path.open('rb'), content_type=asset.mime or 'image/webp')
    response['Cache-Control'] = 'public, max-age=300'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
