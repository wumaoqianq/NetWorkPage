"""好友关系、黑名单、邮箱风格站内分享信件与统一站内通知。"""
import re
import uuid
from datetime import timedelta
from pathlib import Path
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse
from django.utils import timezone

from workspace.http import ApiError, account_id_of, api, avatar_url_of, body, owned
from workspace.mail_files import (
    MAX_FILES_PER_MAIL, file_dto, is_attachment_available, max_bytes as mail_file_max_bytes,
    maybe_cleanup_expired_mail_files, purge_mail_attachments, ttl_hours as mail_file_ttl_hours,
)
from workspace.media import media_path, publish_images, quota_used
from workspace.models import (
    Category, Collection, Endpoint, Friendship, MailFileAttachment, MailMessage, PreviewAsset, Site,
    SiteIconAsset, UserBlock, UserWorkspace, WorkspaceNotification,
)
from workspace.validation import normalized_site, safe_url, string_list, text

User = get_user_model()
MAX_NOTIFICATIONS = 300
MAX_ATTACHMENT_SITES = 50


def peer_dto(user):
    return {
        'id': user.pk,
        'accountId': account_id_of(user),
        'email': user.email,
        'name': user.first_name or user.email,
        'avatarUrl': avatar_url_of(user),
    }


def create_notification(owner, kind, title, description, mail_id='', site_id=''):
    """记录站内通知并保持每账号有界数量。"""
    note = WorkspaceNotification.objects.create(
        owner=owner, kind=kind[:40], title=title[:120], description=description[:500],
        mail_id=str(mail_id or '')[:64], site_id=str(site_id or '')[:64],
    )
    overflow = list(
        WorkspaceNotification.objects.filter(owner=owner)
        .order_by('-created_at', '-id').values_list('pk', flat=True)[MAX_NOTIFICATIONS:]
    )
    if overflow:
        WorkspaceNotification.objects.filter(pk__in=overflow).delete()
    return note


def resolve_target_user(identifier):
    raw = text(str(identifier or ''), 200, True)
    cleaned = re.sub(r'^(?:#|id\s*[:：]\s*)', '', raw, flags=re.IGNORECASE).strip()
    try:
        parsed = uuid.UUID(cleaned)
    except ValueError:
        parsed = None
    if parsed is not None:
        ws = UserWorkspace.objects.select_related('owner').filter(public_id=parsed, owner__is_active=True).first()
        return ws.owner if ws else None
    return User.objects.filter(email__iexact=raw, is_active=True).first()


def friendship_between(user_a, user_b):
    return Friendship.objects.filter(
        Q(requester=user_a, addressee=user_b) | Q(requester=user_b, addressee=user_a)
    ).first()


def are_friends(user_a, user_b):
    return Friendship.objects.filter(
        Q(requester=user_a, addressee=user_b) | Q(requester=user_b, addressee=user_a),
        status='accepted',
    ).exists()


def is_blocked(owner, target):
    return UserBlock.objects.filter(owner=owner, blocked=target).exists()


def _site_snapshot(site, include_notes=False, include_accounts=False):
    payload = site.payload or {}
    snap = {
        'sourceSiteId': str(site.pk),
        'name': payload.get('name', ''),
        'purpose': payload.get('purpose', ''),
        'description': payload.get('description', ''),
        'homepageUrl': payload.get('homepageUrl', ''),
        'category': payload.get('category', ''),
        'kind': payload.get('kind', 'external'),
        'icon': payload.get('icon', ''),
        'tags': list(payload.get('tags', [])),
        'aliases': list(payload.get('aliases', [])),
        'endpoints': [
            {'label': e.get('label', '默认入口'), 'url': e.get('url', ''), 'scope': e.get('scope', '公网')}
            for e in payload.get('endpoints', [])
        ],
    }
    if include_notes and payload.get('notes'):
        snap['notes'] = payload['notes'][:2000]
    if include_accounts and payload.get('accounts'):
        snap['accounts'] = [
            {k: a.get(k, '') for k in ('label', 'username', 'method', 'notes', 'loginUrl') if a.get(k)}
            for a in payload['accounts']
        ]
    return snap


def _sanitize_bundle_sites(raw_sites):
    if not isinstance(raw_sites, list) or not raw_sites:
        raise ApiError('数据包中至少需要包含 1 个网站条目')
    if len(raw_sites) > MAX_ATTACHMENT_SITES:
        raise ApiError(f'单封信件数据包最多附带 {MAX_ATTACHMENT_SITES} 个网站')
    result = []
    for entry in raw_sites:
        if not isinstance(entry, dict):
            raise ApiError('数据包网站条目格式不正确')
        name = text(entry.get('name', ''), 100, True)
        raw_endpoints = entry.get('endpoints') or ([{'url': entry.get('url', ''), 'label': '默认入口', 'scope': '公网'}] if entry.get('url') else [])
        if not isinstance(raw_endpoints, list) or not raw_endpoints:
            raise ApiError(f'数据包网站「{name}」缺少有效网址')
        endpoints = []
        for ep in raw_endpoints[:10]:
            if not isinstance(ep, dict):
                raise ApiError('数据包入口格式不正确')
            endpoints.append({
                'label': text(ep.get('label', '默认入口'), 100) or '默认入口',
                'url': safe_url(ep.get('url', '')),
                'scope': text(ep.get('scope', '公网'), 100) or '公网',
            })
        result.append({
            'name': name,
            'purpose': text(entry.get('purpose', ''), 1000),
            'description': text(entry.get('description', ''), 500),
            'homepageUrl': safe_url(entry['homepageUrl']) if entry.get('homepageUrl') else '',
            'category': text(entry.get('category', ''), 100),
            'kind': 'selfhosted' if entry.get('kind') == 'selfhosted' else 'external',
            'tags': string_list(entry.get('tags', []), maximum=20, limit=30) if isinstance(entry.get('tags'), list) else [],
            'aliases': string_list(entry.get('aliases', []), maximum=20, limit=50) if isinstance(entry.get('aliases'), list) else [],
            'endpoints': endpoints,
        })
    return result


def _enrich_mail_attachments(message):
    attachments = message.attachments or []
    source_ids = set()
    for att in attachments:
        if att.get('type') == 'site':
            if att.get('sourceSiteId'):
                source_ids.add(str(att['sourceSiteId']))
        else:
            for s in att.get('sites') or []:
                if isinstance(s, dict) and s.get('sourceSiteId'):
                    source_ids.add(str(s['sourceSiteId']))

    icons_by_site = {}
    previews_by_site = {}
    if source_ids:
        root = Path(settings.MEDIA_ROOT)
        for icon in SiteIconAsset.objects.filter(owner_id=message.sender_id, site_id__in=source_ids):
            try:
                if media_path(root, icon.storage_key).is_file():
                    icons_by_site[str(icon.site_id)] = icon
            except ApiError:
                pass
        for prev in PreviewAsset.objects.filter(owner_id=message.sender_id, site_id__in=source_ids):
            try:
                if media_path(root, prev.storage_key).is_file() and media_path(root, prev.thumbnail_key).is_file():
                    previews_by_site[str(prev.site_id)] = prev
            except ApiError:
                pass

    def decorate_site(entry, att_idx, site_idx):
        sid = str(entry.get('sourceSiteId') or '')
        cleaned = {k: v for k, v in entry.items() if k != 'sourceSiteId'}
        icon_asset = icons_by_site.get(sid)
        prev_asset = previews_by_site.get(sid)
        icon_url = f'/api/mail/{message.pk}/media/{att_idx}/{site_idx}/icon' if icon_asset else ''
        prev_thumb = f'/api/mail/{message.pk}/media/{att_idx}/{site_idx}/preview?variant=thumb' if prev_asset else ''
        prev_full = f'/api/mail/{message.pk}/media/{att_idx}/{site_idx}/preview?variant=full' if prev_asset else ''
        cleaned['presentation'] = {
            'icon': {'present': bool(icon_asset), 'url': icon_url, 'revision': icon_asset.revision} if icon_asset else {'present': False},
            'preview': {
                'present': bool(prev_asset),
                'thumbUrl': prev_thumb,
                'fullUrl': prev_full,
                'width': prev_asset.width,
                'height': prev_asset.height,
                'revision': prev_asset.revision,
            } if prev_asset else {'present': False},
        }
        return cleaned

    enriched = []
    for att_idx, att in enumerate(attachments):
        if att.get('type') == 'site':
            enriched.append(decorate_site(att, att_idx, 0))
        else:
            copied = {k: v for k, v in att.items() if k != 'sites'}
            copied['sites'] = [decorate_site(s, att_idx, s_idx) for s_idx, s in enumerate(att.get('sites') or []) if isinstance(s, dict)]
            enriched.append(copied)
    return enriched


def _clone_site_media(sender_id, source_site_id, recipient, dest_site, dest_endpoints):
    """将发件人站点的 Logo 与截图独立复制到收件人自己的媒体目录，确保删除互不影响。"""
    if not source_site_id:
        return
    root = Path(settings.MEDIA_ROOT)
    # 1. 复制网站图标
    icon_src = SiteIconAsset.objects.filter(owner_id=sender_id, site_id=source_site_id).first()
    if icon_src:
        try:
            src_path = media_path(root, icon_src.storage_key)
            if src_path.is_file():
                raw = src_path.read_bytes()
                from workspace.icons import icon_quota_used, publish_icon
                if icon_quota_used(recipient) + len(raw) <= settings.ICON_QUOTA_BYTES:
                    new_key = publish_icon(recipient.pk, raw)
                    SiteIconAsset.objects.create(
                        owner=recipient,
                        site=dest_site,
                        storage_key=new_key,
                        mime=icon_src.mime,
                        width=icon_src.width,
                        height=icon_src.height,
                        bytes=len(raw),
                        source_url=icon_src.source_url or (dest_endpoints[0]['url'] if dest_endpoints else ''),
                        source_fingerprint=icon_src.source_fingerprint,
                    )
        except Exception:
            pass
    # 2. 复制网站截图（全图 + 缩略图）
    prev_src = PreviewAsset.objects.filter(owner_id=sender_id, site_id=source_site_id).first()
    if prev_src:
        try:
            full_path = media_path(root, prev_src.storage_key)
            thumb_path = media_path(root, prev_src.thumbnail_key)
            if full_path.is_file() and thumb_path.is_file():
                full_raw = full_path.read_bytes()
                thumb_raw = thumb_path.read_bytes()
                if quota_used(recipient) + len(full_raw) + len(thumb_raw) <= settings.PREVIEW_QUOTA_BYTES:
                    keys = publish_images(recipient.pk, {
                        'full': {'content': full_raw},
                        'thumb': {'content': thumb_raw},
                    })
                    PreviewAsset.objects.create(
                        owner=recipient,
                        site=dest_site,
                        storage_key=keys['full'],
                        thumbnail_key=keys['thumb'],
                        mime=prev_src.mime,
                        width=prev_src.width,
                        height=prev_src.height,
                        bytes=len(full_raw),
                        thumbnail_bytes=len(thumb_raw),
                        source_endpoint_id=dest_endpoints[0]['id'] if dest_endpoints else '',
                        source_url=prev_src.source_url or (dest_endpoints[0]['url'] if dest_endpoints else ''),
                        homepage_url=prev_src.homepage_url,
                        page_kind=prev_src.page_kind,
                        user_confirmed_homepage=prev_src.user_confirmed_homepage,
                        captured_at=prev_src.captured_at,
                        stale=False,
                        source_fingerprint=prev_src.source_fingerprint,
                    )
        except Exception:
            pass


def mail_dto(message, viewer, include_body=False):
    is_sender = message.sender_id == viewer.pk
    attachments = message.attachments or []
    site_total = sum(
        1 if a.get('type') == 'site' else len(a.get('sites', []))
        for a in attachments
    )
    file_records = list(message.file_attachments.all()) if hasattr(message, '_prefetched_objects_cache') and 'file_attachments' in message._prefetched_objects_cache else list(message.file_attachments.order_by('created_at'))
    data = {
        'id': str(message.pk),
        'sender': peer_dto(message.sender),
        'recipient': peer_dto(message.recipient),
        'direction': 'sent' if is_sender else 'inbox',
        'subject': message.subject,
        'preview': (message.body or '').strip()[:120],
        'deliveryStatus': message.delivery_status,
        'failureReason': message.failure_reason,
        'isFriendDelivery': message.is_friend_delivery,
        'readAt': message.read_at.isoformat() if message.read_at else None,
        'acceptedAt': message.accepted_at.isoformat() if message.accepted_at else None,
        'acceptedCount': message.accepted_count,
        'starred': message.recipient_starred if not is_sender else False,
        'attachmentCount': len(attachments),
        'siteCount': site_total,
        'fileCount': len(file_records),
        'createdAt': message.created_at.isoformat(),
    }
    if include_body:
        data['body'] = message.body
        data['attachments'] = _enrich_mail_attachments(message)
        data['files'] = [file_dto(f) for f in file_records]
    return data


def unread_counts(user):
    from enhancements.models import Notification as ReminderNotification
    if getattr(user, 'is_staff', False):
        from workspace.management.commands.checkupdate import sync_cached_update_notification
        sync_cached_update_notification(user)
    unread_mail = MailMessage.objects.filter(
        recipient=user, recipient_deleted=False, delivery_status='delivered', read_at__isnull=True,
    ).count()
    pending_friends = Friendship.objects.filter(addressee=user, status='pending').count()
    unread_notes = (
        WorkspaceNotification.objects.filter(owner=user, read=False).count()
        + ReminderNotification.objects.filter(owner=user, read=False).count()
    )
    return {
        'unreadMailCount': unread_mail,
        'pendingFriendCount': pending_friends,
        'unreadNotificationCount': unread_notes,
    }


@api(['GET'], rate=120)
def friends_list(request):
    user = request.user
    accepted = Friendship.objects.filter(
        Q(requester=user) | Q(addressee=user), status='accepted'
    ).select_related('requester', 'addressee').order_by('-updated_at')
    incoming = Friendship.objects.filter(
        addressee=user, status='pending'
    ).select_related('requester').order_by('-created_at')
    outgoing = Friendship.objects.filter(
        requester=user, status='pending'
    ).select_related('addressee').order_by('-created_at')
    return {
        'me': peer_dto(user),
        'friends': [
            {
                'friendshipId': str(f.pk),
                'user': peer_dto(f.addressee if f.requester_id == user.pk else f.requester),
                'since': f.updated_at.isoformat(),
            }
            for f in accepted
        ],
        'incoming': [
            {'id': str(f.pk), 'from': peer_dto(f.requester), 'note': f.note, 'createdAt': f.created_at.isoformat()}
            for f in incoming
        ],
        'outgoing': [
            {'id': str(f.pk), 'to': peer_dto(f.addressee), 'note': f.note, 'createdAt': f.created_at.isoformat()}
            for f in outgoing
        ],
    }


@api(['POST'], rate=60)
def friend_request_create(request):
    data = body(request)
    target = resolve_target_user(data.get('target', ''))
    note = text(data.get('note', ''), 200)
    if not target:
        raise ApiError('未找到该账号，请检查账号 ID 或注册邮箱', 'user_not_found', 404)
    if target.pk == request.user.pk:
        raise ApiError('不能添加自己为好友')
    if is_blocked(request.user, target):
        raise ApiError('你已将该用户加入黑名单，请先移出黑名单后再添加', 'blocked', 403)
    if is_blocked(target, request.user):
        raise ApiError('无法向该用户发送好友申请', 'blocked_by_target', 403)
    with transaction.atomic():
        existing = friendship_between(request.user, target)
        if existing:
            if existing.status == 'accepted':
                raise ApiError('你们已经是好友了', 'already_friends', 409)
            if existing.requester_id == request.user.pk and existing.status == 'pending':
                raise ApiError('已发送过好友申请，请等待对方确认', 'already_pending', 409)
            if existing.addressee_id == request.user.pk and existing.status == 'pending':
                existing.status = 'accepted'
                existing.save(update_fields=['status', 'updated_at'])
                create_notification(
                    target, 'friend_accepted', '好友申请已通过',
                    f'{peer_dto(request.user)["name"]} 已同意你的好友申请，现在可以互相发送分享信件。',
                )
                return {'status': 'accepted', 'user': peer_dto(target)}
            existing.requester = request.user
            existing.addressee = target
            existing.status = 'pending'
            existing.note = note
            existing.save(update_fields=['requester', 'addressee', 'status', 'note', 'updated_at'])
            item = existing
        else:
            item = Friendship.objects.create(requester=request.user, addressee=target, status='pending', note=note)
        sender_peer = peer_dto(request.user)
        create_notification(
            target, 'friend_request', '收到新的好友申请',
            f'{sender_peer["name"]}（账号 ID：{sender_peer["accountId"]}）请求添加你为好友{f"：{note}" if note else ""}。',
        )
    return {'id': str(item.pk), 'status': 'pending', 'to': peer_dto(target)}


@api(['POST'], rate=60)
def friend_request_respond(request, pk):
    data = body(request)
    action = data.get('action')
    if action not in ('accept', 'decline'):
        raise ApiError('操作必须为 accept 或 decline')
    with transaction.atomic():
        try:
            item = Friendship.objects.select_related('requester', 'addressee').filter(
                pk=pk, addressee=request.user, status='pending'
            ).first()
        except (ValueError, TypeError):
            item = None
        if not item:
            raise ApiError('好友申请不存在或已处理', 'not_found', 404)
        if action == 'accept':
            if is_blocked(request.user, item.requester) or is_blocked(item.requester, request.user):
                raise ApiError('双方存在黑名单关系，无法通过申请', 'blocked', 403)
            item.status = 'accepted'
            item.save(update_fields=['status', 'updated_at'])
            create_notification(
                item.requester, 'friend_accepted', '好友申请已通过',
                f'{peer_dto(request.user)["name"]} 已通过你的好友申请。',
            )
        else:
            item.status = 'declined'
            item.save(update_fields=['status', 'updated_at'])
    return {'id': str(item.pk), 'status': item.status}


@api(['DELETE'], rate=60)
def friend_remove(request, user_id):
    deleted, _ = Friendship.objects.filter(
        Q(requester=request.user, addressee_id=user_id) | Q(requester_id=user_id, addressee=request.user)
    ).delete()
    if not deleted:
        raise ApiError('好友关系不存在', 'not_found', 404)
    return {'removed': True}


@api(['GET', 'POST'], rate=60)
def blocks(request):
    if request.method == 'GET':
        items = UserBlock.objects.filter(owner=request.user).select_related('blocked').order_by('-created_at')
        return {
            'blocks': [
                {'user': peer_dto(b.blocked), 'reason': b.reason, 'createdAt': b.created_at.isoformat()}
                for b in items
            ]
        }
    data = body(request)
    target = resolve_target_user(data.get('target', ''))
    reason = text(data.get('reason', ''), 200)
    if not target:
        raise ApiError('未找到该用户', 'user_not_found', 404)
    if target.pk == request.user.pk:
        raise ApiError('不能拉黑自己')
    with transaction.atomic():
        block, _ = UserBlock.objects.update_or_create(
            owner=request.user, blocked=target, defaults={'reason': reason}
        )
        Friendship.objects.filter(
            Q(requester=request.user, addressee=target) | Q(requester=target, addressee=request.user)
        ).delete()
    return {'user': peer_dto(target), 'reason': block.reason, 'createdAt': block.created_at.isoformat()}


@api(['DELETE'], rate=60)
def block_remove(request, user_id):
    deleted, _ = UserBlock.objects.filter(owner=request.user, blocked_id=user_id).delete()
    if not deleted:
        raise ApiError('黑名单记录不存在', 'not_found', 404)
    return {'removed': True}


@api(['GET', 'POST'], rate=120)
def mail_box(request):
    if request.method == 'GET':
        maybe_cleanup_expired_mail_files()
        box = request.GET.get('box', 'inbox')
        query = (request.GET.get('q') or '').strip()
        if box == 'sent':
            qs = MailMessage.objects.filter(sender=request.user, sender_deleted=False)
        elif box == 'starred':
            qs = MailMessage.objects.filter(
                recipient=request.user, recipient_deleted=False,
                delivery_status='delivered', recipient_starred=True,
            )
        else:
            qs = MailMessage.objects.filter(
                recipient=request.user, recipient_deleted=False, delivery_status='delivered',
            )
        if query:
            qs = qs.filter(
                Q(subject__icontains=query) | Q(body__icontains=query)
                | Q(sender__email__icontains=query) | Q(sender__first_name__icontains=query)
                | Q(recipient__email__icontains=query) | Q(recipient__first_name__icontains=query)
            )
        records = qs.select_related('sender', 'recipient').prefetch_related('file_attachments').order_by('-created_at')[:100]
        sent_count = MailMessage.objects.filter(sender=request.user, sender_deleted=False).count()
        return {
            'messages': [mail_dto(m, request.user) for m in records],
            'sentCount': sent_count,
            **unread_counts(request.user),
        }

    data = body(request)
    subject = text(data.get('subject', ''), 160, True)
    content = text(data.get('body', ''), 5000)
    recipient_raw = text(str(data.get('recipient', '')), 200, True)
    include_notes = data.get('includeNotes') is True
    include_accounts = data.get('includeAccounts') is True
    if include_accounts and data.get('confirmAccounts') is not True:
        raise ApiError('附带账号说明前请显式确认接收方与内容均合适')
    recipient = resolve_target_user(recipient_raw)
    if not recipient:
        create_notification(
            request.user, 'mail_failed', '信件发送失败',
            f'发往「{recipient_raw}」的信件《{subject}》发送失败：未找到该账号 ID 或邮箱。',
        )
        raise ApiError('未找到收件人账号，请核对账号 ID 或邮箱', 'recipient_not_found', 404)
    if recipient.pk == request.user.pk:
        raise ApiError('不能给自己发送信件')

    site_ids = string_list(data.get('siteIds', []), maximum=MAX_ATTACHMENT_SITES, limit=100) if data.get('siteIds') else []
    collection_ids = string_list(data.get('collectionIds', []), maximum=10, limit=100) if data.get('collectionIds') else []
    attachments = []
    total_sites = 0

    if site_ids:
        owned_sites = {str(s.pk): s for s in Site.objects.filter(owner=request.user, pk__in=site_ids)}
        for sid in site_ids:
            site = owned_sites.get(sid)
            if not site or site.payload.get('deleted'):
                continue
            attachments.append({'type': 'site', **_site_snapshot(site, include_notes, include_accounts)})
            total_sites += 1

    if collection_ids:
        owned_cols = list(Collection.objects.filter(owner=request.user, pk__in=collection_ids))
        all_active = list(Site.objects.filter(owner=request.user))
        for col in owned_cols:
            cid = str(col.pk)
            members = [
                _site_snapshot(s, include_notes, include_accounts)
                for s in all_active
                if not s.payload.get('deleted') and not s.payload.get('archived') and cid in (s.payload.get('collections') or [])
            ]
            if not members:
                continue
            total_sites += len(members)
            if total_sites > MAX_ATTACHMENT_SITES:
                raise ApiError(f'单封信件最多附带 {MAX_ATTACHMENT_SITES} 个网站')
            attachments.append({
                'type': 'collection', 'name': col.name, 'description': col.description, 'sites': members,
            })

    bundle = data.get('dataBundle')
    if bundle is not None:
        if not isinstance(bundle, dict):
            raise ApiError('数据包格式不正确')
        label = text(bundle.get('label', '分享数据包'), 100) or '分享数据包'
        bundle_sites = _sanitize_bundle_sites(bundle.get('sites'))
        total_sites += len(bundle_sites)
        if total_sites > MAX_ATTACHMENT_SITES:
            raise ApiError(f'单封信件最多附带 {MAX_ATTACHMENT_SITES} 个网站')
        attachments.append({'type': 'data_bundle', 'label': label, 'sites': bundle_sites})

    file_ids = string_list(data.get('fileAttachmentIds', []), maximum=MAX_FILES_PER_MAIL, limit=64) if data.get('fileAttachmentIds') else []

    if not content and not attachments and not file_ids:
        raise ApiError('请填写信件正文或附加至少一项要分享的内容/文件')

    with transaction.atomic():
        file_records = []
        if file_ids:
            now = timezone.now()
            parsed_ids = []
            for raw_fid in file_ids:
                try:
                    parsed_ids.append(uuid.UUID(raw_fid))
                except ValueError:
                    raise ApiError('文件附件编号格式不正确')
            found_map = {
                str(f.pk): f
                for f in MailFileAttachment.objects.filter(uploader=request.user, mail__isnull=True, pk__in=parsed_ids)
            }
            if len(found_map) != len(set(str(x) for x in parsed_ids)):
                raise ApiError('部分文件附件不存在、已被使用或已过期，请重新上传')
            total_file_bytes = 0
            for raw_fid in file_ids:
                f = found_map[str(uuid.UUID(raw_fid))]
                if not is_attachment_available(f, now):
                    raise ApiError(f'文件「{f.original_name}」未上传完成或已过期，请重新上传')
                total_file_bytes += f.size
                file_records.append(f)
            if total_file_bytes > mail_file_max_bytes():
                raise ApiError(f'单封信件文件附件总大小不能超过 {mail_file_max_bytes() / (1024 ** 3):.1f} GB', 'file_too_large', 413)

        if is_blocked(request.user, recipient):
            raise ApiError('你已将对方加入黑名单，请先解除拉黑后再发送', 'blocked', 403)
        blocked_by_peer = is_blocked(recipient, request.user)
        friend_flag = are_friends(request.user, recipient)
        if blocked_by_peer:
            msg = MailMessage.objects.create(
                sender=request.user, recipient=recipient, subject=subject, body=content,
                attachments=attachments, delivery_status='failed',
                failure_reason='对方已拒收该信件（黑名单拦截）', is_friend_delivery=False,
            )
            if file_records:
                now = timezone.now()
                for f in file_records:
                    f.mail = msg
                    f.status = 'expired'
                    f.cleaned_at = now
                    f.save(update_fields=['mail', 'status', 'cleaned_at'])
                purge_mail_attachments(msg)
            create_notification(
                request.user, 'mail_failed', '信件发送失败',
                f'发往 {peer_dto(recipient)["name"]} 的信件《{subject}》发送失败：对方已拒收该信件。',
                mail_id=msg.pk,
            )
            return {'mail': mail_dto(msg, request.user, include_body=True), 'delivered': False}

        msg = MailMessage.objects.create(
            sender=request.user, recipient=recipient, subject=subject, body=content,
            attachments=attachments, delivery_status='delivered', is_friend_delivery=friend_flag,
        )
        if file_records:
            exp = timezone.now() + timedelta(hours=mail_file_ttl_hours())
            for f in file_records:
                f.mail = msg
                f.expires_at = exp
                f.save(update_fields=['mail', 'expires_at'])
        parts = []
        if total_sites:
            parts.append(f'{total_sites} 个网站')
        if file_records:
            parts.append(f'{len(file_records)} 个文件附件')
        summary_suffix = f'（附带{"、".join(parts)}）' if parts else ''
        sender_name = peer_dto(request.user)['name']
        create_notification(
            recipient, 'mail_received', '收到新站内信件',
            f'{sender_name} 向你发送了信件《{subject}》{summary_suffix}。',
            mail_id=msg.pk,
        )
    return {'mail': mail_dto(msg, request.user, include_body=True), 'delivered': True}


def _get_mail_for_user(user, pk):
    try:
        msg = MailMessage.objects.select_related('sender', 'recipient').filter(pk=pk).first()
    except (ValueError, TypeError):
        msg = None
    if not msg:
        raise ApiError('信件不存在', 'not_found', 404)
    if msg.sender_id == user.pk and not msg.sender_deleted:
        return msg
    if msg.recipient_id == user.pk and not msg.recipient_deleted and msg.delivery_status == 'delivered':
        return msg
    raise ApiError('信件不存在', 'not_found', 404)


@api(['GET', 'PATCH', 'DELETE'], rate=180)
def mail_detail(request, pk):
    with transaction.atomic():
        msg = _get_mail_for_user(request.user, pk)
        is_recipient = msg.recipient_id == request.user.pk
        if request.method == 'GET':
            if is_recipient and msg.read_at is None:
                msg.read_at = timezone.now()
                msg.save(update_fields=['read_at'])
                create_notification(
                    msg.sender, 'mail_viewed', '信件已被查看',
                    f'{peer_dto(request.user)["name"]} 已查看你发送的信件《{msg.subject}》。',
                    mail_id=msg.pk,
                )
            return {'mail': mail_dto(msg, request.user, include_body=True)}
        if request.method == 'PATCH':
            data = body(request)
            if not is_recipient:
                raise ApiError('仅收件人可修改星标或已读状态', 'forbidden', 403)
            fields = []
            if 'starred' in data:
                if not isinstance(data['starred'], bool):
                    raise ApiError('星标参数不正确')
                msg.recipient_starred = data['starred']
                fields.append('recipient_starred')
            if 'read' in data:
                if not isinstance(data['read'], bool):
                    raise ApiError('已读参数不正确')
                msg.read_at = timezone.now() if data['read'] else None
                fields.append('read_at')
            if fields:
                msg.save(update_fields=fields)
            return {'mail': mail_dto(msg, request.user, include_body=True)}
        # DELETE
        if is_recipient:
            msg.recipient_deleted = True
        else:
            msg.sender_deleted = True
        if msg.sender_deleted and (msg.recipient_deleted or msg.delivery_status == 'failed'):
            purge_mail_attachments(msg)
            msg.delete()
        else:
            msg.save(update_fields=['sender_deleted', 'recipient_deleted'])
        return {'deleted': True}


@api(['POST'], rate=60)
def mail_accept(request, pk):
    """收件人将信件中附带的网站/工作集/数据包一键收入自己的网站库。"""
    from workspace.library import save_site
    data = body(request)
    attachment_index = data.get('attachmentIndex')
    with transaction.atomic():
        msg = _get_mail_for_user(request.user, pk)
        if msg.recipient_id != request.user.pk:
            raise ApiError('只有收件人可以收取信件中的分享内容', 'forbidden', 403)
        attachments = msg.attachments or []
        if not attachments:
            raise ApiError('这封信件没有可收取的网站附件')
        targets = attachments if attachment_index is None else [attachments[int(attachment_index)]]
        imported = []
        skipped = 0
        created_collections = []
        existing_urls = set(Endpoint.objects.filter(owner=request.user).values_list('url', flat=True))
        for att in targets:
            col_ids = []
            if att.get('type') == 'collection' and att.get('name'):
                col, created = Collection.objects.get_or_create(
                    owner=request.user, name=text(att['name'], 100, True),
                    defaults={'description': text(att.get('description', ''), 500)},
                )
                col_ids = [str(col.pk)]
                if created:
                    created_collections.append(col.name)
            entries = [att] if att.get('type') == 'site' else list(att.get('sites') or [])
            for item in entries:
                endpoints = item.get('endpoints') or []
                clean_eps = []
                for ep in endpoints:
                    try:
                        url = safe_url(ep.get('url', ''))
                    except ApiError:
                        continue
                    if url in existing_urls:
                        continue
                    clean_eps.append({
                        'id': str(uuid.uuid4()),
                        'label': text(ep.get('label', '默认入口'), 100) or '默认入口',
                        'url': url,
                        'scope': text(ep.get('scope', '公网'), 100) or '公网',
                    })
                if not clean_eps:
                    skipped += 1
                    continue
                cat_name = text(item.get('category', ''), 100)
                if cat_name and not Category.objects.filter(owner=request.user, name=cat_name).exists():
                    Category.objects.create(owner=request.user, name=cat_name)
                site_data = {
                    'name': text(item.get('name', '未命名网站'), 100, True),
                    'purpose': text(item.get('purpose', ''), 1000),
                    'description': text(item.get('description', ''), 500),
                    'homepageUrl': item.get('homepageUrl', ''),
                    'notes': text(item.get('notes', ''), 2000),
                    'category': cat_name,
                    'kind': 'selfhosted' if item.get('kind') == 'selfhosted' else 'external',
                    'icon': text(item.get('icon', ''), 40),
                    'tags': item.get('tags', []),
                    'aliases': item.get('aliases', []),
                    'collections': col_ids,
                    'endpoints': clean_eps,
                    'accounts': item.get('accounts', []),
                    'inbox': False,
                }
                site = save_site(request.user, site_data)
                _clone_site_media(msg.sender_id, item.get('sourceSiteId'), request.user, site, clean_eps)
                for ep in clean_eps:
                    existing_urls.add(ep['url'])
                imported.append(site)
        now = timezone.now()
        if msg.read_at is None:
            msg.read_at = now
        if imported:
            msg.accepted_at = now
            msg.accepted_count = (msg.accepted_count or 0) + len(imported)
            msg.save(update_fields=['read_at', 'accepted_at', 'accepted_count'])
            create_notification(
                msg.sender, 'mail_accepted', '信件分享已被收取',
                f'{peer_dto(request.user)["name"]} 已收取你信件《{msg.subject}》中的 {len(imported)} 个网站。',
                mail_id=msg.pk,
            )
            names = '、'.join(s.payload['name'] for s in imported[:3])
            more = f' 等 {len(imported)} 个网站' if len(imported) > 3 else ''
            create_notification(
                request.user, 'site_created', '站内成功新增收藏站',
                f'已从信件《{msg.subject}》成功收入「{names}」{more}。',
                mail_id=msg.pk, site_id=imported[0].pk,
            )
        else:
            msg.save(update_fields=['read_at'])
    return {
        'importedCount': len(imported),
        'skippedCount': skipped,
        'createdCollections': created_collections,
        'mail': mail_dto(msg, request.user, include_body=True),
    }


@api(['GET'], rate=300)
def mail_media(request, pk, att_idx, site_idx, kind):
    """为信件发件人或收件人安全返回信件附件中网站的 Logo 或截图。"""
    if kind not in ('icon', 'preview'):
        raise ApiError('媒体类型不支持', 'not_found', 404)
    msg = _get_mail_for_user(request.user, pk)
    attachments = msg.attachments or []
    if att_idx < 0 or att_idx >= len(attachments):
        raise ApiError('附件不存在', 'not_found', 404)
    att = attachments[att_idx]
    if att.get('type') == 'site':
        if site_idx != 0:
            raise ApiError('网站条目不存在', 'not_found', 404)
        entry = att
    else:
        sites = att.get('sites') or []
        if site_idx < 0 or site_idx >= len(sites):
            raise ApiError('网站条目不存在', 'not_found', 404)
        entry = sites[site_idx]
    source_site_id = entry.get('sourceSiteId') if isinstance(entry, dict) else None
    if not source_site_id:
        raise ApiError('媒体不存在', 'not_found', 404)

    root = Path(settings.MEDIA_ROOT)
    if kind == 'icon':
        asset = SiteIconAsset.objects.filter(owner_id=msg.sender_id, site_id=source_site_id).first()
        if not asset:
            raise ApiError('图标不存在', 'not_found', 404)
        path = media_path(root, asset.storage_key)
    else:
        asset = PreviewAsset.objects.filter(owner_id=msg.sender_id, site_id=source_site_id).first()
        if not asset:
            raise ApiError('截图不存在', 'not_found', 404)
        variant = request.GET.get('variant', 'thumb')
        key = asset.storage_key if variant == 'full' else asset.thumbnail_key
        path = media_path(root, key)
    if not path.is_file():
        raise ApiError('媒体文件已失效', 'not_found', 404)
    response = FileResponse(path.open('rb'), content_type=asset.mime or 'image/webp')
    response['Cache-Control'] = 'private, max-age=300'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api(['GET'], rate=120)
def notifications_feed(request):
    from enhancements.models import Notification as ReminderNotification
    ws_items = [
        {
            'id': f'ws:{n.pk}',
            'kind': n.kind,
            'title': n.title,
            'description': n.description,
            'mailId': n.mail_id or None,
            'siteId': n.site_id or None,
            'read': n.read,
            'createdAt': n.created_at.isoformat(),
        }
        for n in WorkspaceNotification.objects.filter(owner=request.user).order_by('-created_at')[:150]
    ]
    rem_items = [
        {
            'id': f'rem:{n.pk}',
            'kind': 'reminder',
            'title': '站点到期提醒',
            'description': n.reminder.description,
            'mailId': None,
            'siteId': str(n.reminder.site_id),
            'read': n.read,
            'createdAt': n.created_at.isoformat(),
        }
        for n in ReminderNotification.objects.filter(owner=request.user).select_related('reminder').order_by('-created_at')[:100]
    ]
    merged = sorted(ws_items + rem_items, key=lambda item: item['createdAt'], reverse=True)[:200]
    unread = sum(1 for item in merged if not item['read'])
    return {'notifications': merged, 'unreadCount': unread}


@api(['PATCH', 'DELETE'], rate=180)
def notification_detail(request, pk):
    from enhancements.models import Notification as ReminderNotification
    if pk.startswith('ws:'):
        item = owned(WorkspaceNotification, request.user, pk[3:])
        if request.method == 'DELETE':
            item.delete()
            return {'deleted': True}
        value = body(request).get('read')
        if not isinstance(value, bool):
            raise ApiError('已读状态必须为布尔值')
        item.read = value
        item.save(update_fields=['read'])
        return {'id': pk, 'read': item.read}
    if pk.startswith('rem:'):
        item = owned(ReminderNotification, request.user, pk[4:])
        if request.method == 'DELETE':
            item.delete()
            return {'deleted': True}
        value = body(request).get('read')
        if not isinstance(value, bool):
            raise ApiError('已读状态必须为布尔值')
        item.read = value
        item.save(update_fields=['read'])
        return {'id': pk, 'read': item.read}
    raise ApiError('通知不存在', 'not_found', 404)


@api(['POST'], rate=60)
def notifications_read_all(request):
    from enhancements.models import Notification as ReminderNotification
    WorkspaceNotification.objects.filter(owner=request.user, read=False).update(read=True)
    ReminderNotification.objects.filter(owner=request.user, read=False).update(read=True)
    return {'ok': True}
