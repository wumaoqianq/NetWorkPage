"""个人资料导入导出与管理员全站数据导入导出：先校验预览，再在单事务内原子提交。"""
import json
import uuid
from datetime import timedelta
from django.conf import settings
from django.contrib.auth.models import User
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from workspace.models import (
    ImportJob, Site, Endpoint, Category, Collection, UserWorkspace,
    Friendship, UserBlock, MailMessage, AuditEvent,
)
from workspace.http import api, body, owned, account_id_of, theme_of, VALID_THEMES, ApiError
from workspace.validation import normalized_site, text
from workspace.library import site_dto, collection_dto, save_site, defaults
from workspace.browser_bookmarks import browser_content, SOURCES


def parse_content(data):
    content = data.get('content')
    if len(json.dumps(content, ensure_ascii=False).encode()) > 5 * 1024 * 1024:
        raise ApiError('导入文件不能超过 5MB')
    if data.get('format') == 'html':
        if not isinstance(content, str):
            raise ApiError('HTML 导入需要文字内容')
        return browser_content(content, 'html')
    if data.get('format') == 'chromium':
        return browser_content(content, 'chromium')
    if data.get('format') != 'json':
        raise ApiError('仅支持 JSON 或 HTML 导入')
    if isinstance(content, str):
        try:
            content = json.loads(content)
        except ValueError:
            raise ApiError('JSON 文件格式不正确')
    if isinstance(content, dict) and content.get('scope') == 'full_site':
        raise ApiError('这是全站数据备份文件，请管理员使用「全站数据导入」入口导入')
    if isinstance(content, list):
        content = {'sites': content}
    if not isinstance(content, dict) or not isinstance(content.get('sites'), list):
        raise ApiError('JSON 需要包含 sites 数组')
    if content.get('version', 1) != 1:
        raise ApiError('不支持该导出格式版本')
    return content


def validate_organization(content):
    categories = content.get('categories', [])
    collections = content.get('collections', [])
    if not isinstance(categories, list) or len(categories) > 200 or not isinstance(collections, list) or len(collections) > 200:
        raise ApiError('分类或工作集格式不正确')
    categories = [text(name, 100, True) for name in categories]
    normalized = []
    seen = set()
    for item in collections:
        if not isinstance(item, dict):
            raise ApiError('工作集格式不正确')
        old_id = text(item.get('id', ''), 100, True)
        if old_id in seen:
            raise ApiError('工作集编号重复')
        seen.add(old_id)
        normalized.append({'id': old_id, 'name': text(item.get('name', ''), 100, True),
                           'description': text(item.get('description', ''), 500)})
    return categories, normalized


@api(['POST'], rate=10)
def preview(request):
    defaults(request.user)
    data = body(request)
    source = data.get('source', '')
    if source and source not in SOURCES:
        raise ApiError('浏览器来源不正确')
    content = parse_content(data)
    if len(content['sites']) > 500:
        raise ApiError('一次最多导入 500 条网站')
    categories, collections = validate_organization(content)
    collection_ids = {item['id'] for item in collections}
    own_collection_ids = set(str(pk) for pk in Collection.objects.filter(owner=request.user).values_list('pk', flat=True))
    own_categories = set(Category.objects.filter(owner=request.user).values_list('name', flat=True))
    urls = set(Endpoint.objects.filter(owner=request.user).values_list('url', flat=True))
    entries, duplicates = [], 0
    for item in content['sites']:
        site = normalized_site(item, request.user, check_relations=False)
        if set(site['collections']) - collection_ids - own_collection_ids:
            raise ApiError('导入网站引用了不存在的工作集')
        if site['category'] and site['category'] not in set(categories) | own_categories:
            categories.append(site['category'])
        site_urls = {entry['url'] for entry in site['endpoints']}
        if urls & site_urls:
            duplicates += 1
            continue
        urls.update(site_urls)
        entries.append(site)
    job = ImportJob.objects.create(owner=request.user, payload={'scope': 'account', 'sites': entries, 'categories': categories,
        'collections': collections}, expires_at=timezone.now()+timedelta(hours=1))
    skipped = content.get('skippedUnsupported', 0)
    warnings = ['重复网址将跳过，已有个人资料不会被覆盖'] if duplicates else []
    if skipped:
        warnings.append(f'已跳过 {skipped} 条不支持的网址（如浏览器内部页面、脚本或带凭据网址）')
    return {'id': str(job.pk), 'count': len(entries), 'duplicates': duplicates, 'source': source,
            'skippedUnsupported': skipped, 'preview': entries[:20], 'warnings': warnings}


@api(['POST'], rate=20)
def commit(request, pk):
    with transaction.atomic():
        job = owned(ImportJob, request.user, pk)
        if job.payload.get('scope') == 'full_site':
            raise ApiError('请使用全站导入提交接口', 'validation_error', 400)
        if job.result is not None:
            return job.result
        if job.expires_at <= timezone.now():
            raise ApiError('导入预览已过期，请重新上传', 'import_expired', 410)
        mapping = {}
        for item in job.payload['collections']:
            collection = Collection.objects.create(owner=request.user, name=item['name'], description=item['description'])
            mapping[item['id']] = str(collection.pk)
        for name in job.payload['categories']:
            Category.objects.get_or_create(owner=request.user, name=name)
        imported, skipped = 0, 0
        for item in job.payload['sites']:
            if Endpoint.objects.filter(owner=request.user, url__in=[entry['url'] for entry in item['endpoints']]).exists():
                skipped += 1
                continue
            item = {**item, 'collections': [mapping.get(pk, pk) for pk in item['collections']]}
            save_site(request.user, item)
            imported += 1
        job.result = {'imported': imported, 'skipped': skipped}
        if imported > 0:
            from workspace.social import create_notification
            create_notification(
                request.user, 'import_completed', '本账户资料导入完成',
                f'已成功导入 {imported} 个网站{f"（跳过 {skipped} 个重复项）" if skipped else ""}。',
            )
        job.save(update_fields=['result'])
        return job.result


@api(['GET'])
def export(request):
    defaults(request.user)
    return {
        'version': 1,
        'scope': 'account',
        'exportedAt': timezone.now().isoformat(),
        'account': {
            'email': request.user.email,
            'name': request.user.first_name or request.user.email,
            'accountId': account_id_of(request.user),
            'theme': theme_of(request.user),
        },
        'sites': [site_dto(site) for site in Site.objects.filter(owner=request.user)[:settings.MAX_SITES]],
        'collections': [collection_dto(c) for c in Collection.objects.filter(owner=request.user)],
        'categories': list(Category.objects.filter(owner=request.user).values_list('name', flat=True)),
    }


# ==========================================================================
# 管理员专属：全站数据导出与导入（涵盖全部账户资料及站内通信关系，绝不导出密码与设备令牌）
# ==========================================================================

@api(['GET'], admin=True, rate=10)
def admin_export(request):
    all_users = list(User.objects.order_by('id')[:1000])
    accounts = []
    total_sites = 0
    total_categories = 0
    total_collections = 0
    for u in all_users:
        defaults(u)
        cats = list(Category.objects.filter(owner=u).values_list('name', flat=True))
        cols = [collection_dto(c) for c in Collection.objects.filter(owner=u)]
        sites = [site_dto(s) for s in Site.objects.filter(owner=u)[:settings.MAX_SITES]]
        total_sites += len(sites)
        total_categories += len(cats)
        total_collections += len(cols)
        accounts.append({
            'email': u.email,
            'name': u.first_name or u.email,
            'accountId': account_id_of(u),
            'theme': theme_of(u),
            'isAdmin': bool(u.is_staff),
            'isActive': bool(u.is_active),
            'dateJoined': u.date_joined.isoformat() if u.date_joined else None,
            'categories': cats,
            'collections': cols,
            'sites': sites,
        })

    friendships = [
        {
            'requesterEmail': f.requester.email,
            'addresseeEmail': f.addressee.email,
            'status': f.status,
            'note': f.note,
            'createdAt': f.created_at.isoformat(),
        }
        for f in Friendship.objects.select_related('requester', 'addressee').order_by('created_at')[:5000]
    ]
    blocks = [
        {
            'ownerEmail': b.owner.email,
            'blockedEmail': b.blocked.email,
            'reason': b.reason,
            'createdAt': b.created_at.isoformat(),
        }
        for b in UserBlock.objects.select_related('owner', 'blocked').order_by('created_at')[:5000]
    ]
    mails = [
        {
            'id': str(m.pk),
            'senderEmail': m.sender.email,
            'recipientEmail': m.recipient.email,
            'subject': m.subject,
            'body': m.body,
            'attachments': m.attachments if isinstance(m.attachments, list) else [],
            'deliveryStatus': m.delivery_status,
            'failureReason': m.failure_reason,
            'isFriendDelivery': bool(m.is_friend_delivery),
            'readAt': m.read_at.isoformat() if m.read_at else None,
            'acceptedAt': m.accepted_at.isoformat() if m.accepted_at else None,
            'acceptedCount': m.accepted_count,
            'senderDeleted': bool(m.sender_deleted),
            'recipientDeleted': bool(m.recipient_deleted),
            'recipientStarred': bool(m.recipient_starred),
            'createdAt': m.created_at.isoformat(),
        }
        for m in MailMessage.objects.select_related('sender', 'recipient').order_by('created_at')[:5000]
    ]

    AuditEvent.objects.create(event='site_export', actor_id=request.user.pk)
    return {
        'version': 2,
        'scope': 'full_site',
        'exportedAt': timezone.now().isoformat(),
        'exportedBy': request.user.email,
        'summary': {
            'accounts': len(accounts),
            'sites': total_sites,
            'categories': total_categories,
            'collections': total_collections,
            'friendships': len(friendships),
            'blocks': len(blocks),
            'mails': len(mails),
        },
        'accounts': accounts,
        'friendships': friendships,
        'blocks': blocks,
        'mails': mails,
    }


def parse_full_site_content(data):
    content = data.get('content')
    if len(json.dumps(content, ensure_ascii=False).encode()) > 18 * 1024 * 1024:
        raise ApiError('全站导入文件不能超过 18MB')
    if isinstance(content, str):
        try:
            content = json.loads(content)
        except ValueError:
            raise ApiError('JSON 文件格式不正确')
    if not isinstance(content, dict) or content.get('scope') != 'full_site' or content.get('version') != 2:
        raise ApiError('请选择由管理员导出的全站数据 JSON 文件（version=2, scope=full_site）')
    accounts = content.get('accounts')
    if not isinstance(accounts, list) or not accounts:
        raise ApiError('全站备份中缺少有效的 accounts 账户列表')
    if len(accounts) > 1000:
        raise ApiError('单次最多导入 1000 个账户')
    return content


@api(['POST'], admin=True, rate=10)
def admin_import_preview(request):
    data = body(request)
    mode = data.get('mode', 'merge')
    if mode not in ('merge', 'replace'):
        raise ApiError('导入模式仅支持 merge（合并）或 replace（覆盖重建账户资料）')
    content = parse_full_site_content(data)

    seen_emails = set()
    normalized_accounts = []
    accounts_preview = []
    existing_count = 0
    new_count = 0
    total_sites = 0
    new_sites_total = 0
    dup_sites_total = 0
    total_categories = 0
    total_collections = 0

    for raw_acc in content['accounts']:
        if not isinstance(raw_acc, dict):
            raise ApiError('账户条目格式不正确')
        email = text(raw_acc.get('email', ''), 254, True).lower()
        validate_email(email)
        if email in seen_emails:
            raise ApiError(f'全站备份中存在重复账户邮箱：{email}')
        seen_emails.add(email)
        name = text(raw_acc.get('name', ''), 100) or email
        is_admin = bool(raw_acc.get('isAdmin', False))
        is_active = bool(raw_acc.get('isActive', True))
        raw_aid = str(raw_acc.get('accountId', '') or '').strip()
        parsed_aid = ''
        if raw_aid:
            try:
                parsed_aid = str(uuid.UUID(raw_aid))
            except ValueError:
                parsed_aid = ''

        raw_sites = raw_acc.get('sites', [])
        if not isinstance(raw_sites, list):
            raise ApiError(f'账户 {email} 的 sites 字段必须是数组')
        categories, collections = validate_organization(raw_acc)
        collection_ids = {item['id'] for item in collections}

        existing_user = User.objects.filter(Q(username__iexact=email) | Q(email__iexact=email)).first()
        if existing_user:
            existing_count += 1
            own_collection_ids = set(str(pk) for pk in Collection.objects.filter(owner=existing_user).values_list('pk', flat=True))
            own_categories = set(Category.objects.filter(owner=existing_user).values_list('name', flat=True))
            existing_urls = set(Endpoint.objects.filter(owner=existing_user).values_list('url', flat=True)) if mode == 'merge' else set()
        else:
            new_count += 1
            own_collection_ids = set()
            own_categories = set()
            existing_urls = set()

        acc_sites = []
        acc_dups = 0
        for item in raw_sites:
            total_sites += 1
            if total_sites > 20000:
                raise ApiError('单次全站导入网站总数不能超过 20000 条')
            site = normalized_site(item, existing_user or request.user, check_relations=False)
            # 过滤掉仅存在于旧账户且在 replace 模式下不可用的工作集引用，避免跨库导入中断
            valid_col_ids = collection_ids | (own_collection_ids if mode == 'merge' else set())
            site['collections'] = [cid for cid in site['collections'] if cid in valid_col_ids]
            if site['category'] and site['category'] not in set(categories) | (own_categories if mode == 'merge' else set()):
                categories.append(site['category'])
            site_urls = {entry['url'] for entry in site['endpoints']}
            if existing_urls & site_urls:
                acc_dups += 1
                continue
            existing_urls.update(site_urls)
            visit_count = item.get('visitCount', 0) if isinstance(item, dict) else 0
            last_visited = item.get('lastVisitedAt') if isinstance(item, dict) else None
            acc_sites.append({
                'data': site,
                'visitCount': max(0, int(visit_count)) if isinstance(visit_count, int) else 0,
                'lastVisitedAt': last_visited if isinstance(last_visited, str) else None,
            })

        new_sites_total += len(acc_sites)
        dup_sites_total += acc_dups
        total_categories += len(categories)
        total_collections += len(collections)

        normalized_accounts.append({
            'email': email,
            'name': name,
            'accountId': parsed_aid,
            'theme': raw_acc.get('theme') if raw_acc.get('theme') in VALID_THEMES else 'light',
            'isAdmin': is_admin,
            'isActive': is_active,
            'categories': categories,
            'collections': collections,
            'sites': acc_sites,
        })
        accounts_preview.append({
            'email': email,
            'name': name,
            'exists': bool(existing_user),
            'isAdmin': is_admin,
            'isActive': is_active,
            'siteCount': len(raw_sites),
            'newSites': len(acc_sites),
            'duplicateSites': acc_dups,
        })

    # 校验可选的好友、黑名单、站内信
    raw_friendships = content.get('friendships', [])
    raw_blocks = content.get('blocks', [])
    raw_mails = content.get('mails', [])
    if not isinstance(raw_friendships, list) or not isinstance(raw_blocks, list) or not isinstance(raw_mails, list):
        raise ApiError('好友、黑名单或信件数据格式不正确')

    norm_friendships = []
    for f in raw_friendships[:5000]:
        if not isinstance(f, dict):
            continue
        req_e = text(f.get('requesterEmail', ''), 254).lower()
        add_e = text(f.get('addresseeEmail', ''), 254).lower()
        status = f.get('status', 'accepted')
        if req_e and add_e and req_e != add_e and status in ('pending', 'accepted', 'declined'):
            norm_friendships.append({
                'requesterEmail': req_e, 'addresseeEmail': add_e,
                'status': status, 'note': text(f.get('note', ''), 200),
            })

    norm_blocks = []
    for b in raw_blocks[:5000]:
        if not isinstance(b, dict):
            continue
        own_e = text(b.get('ownerEmail', ''), 254).lower()
        blk_e = text(b.get('blockedEmail', ''), 254).lower()
        if own_e and blk_e and own_e != blk_e:
            norm_blocks.append({
                'ownerEmail': own_e, 'blockedEmail': blk_e,
                'reason': text(b.get('reason', ''), 200),
            })

    norm_mails = []
    for m in raw_mails[:5000]:
        if not isinstance(m, dict):
            continue
        s_e = text(m.get('senderEmail', ''), 254).lower()
        r_e = text(m.get('recipientEmail', ''), 254).lower()
        subj = text(m.get('subject', ''), 160)
        if not (s_e and r_e and subj):
            continue
        mid = ''
        raw_id = str(m.get('id', '') or '').strip()
        if raw_id:
            try:
                mid = str(uuid.UUID(raw_id))
            except ValueError:
                mid = ''
        attachments = m.get('attachments', [])
        if not isinstance(attachments, list):
            attachments = []
        norm_mails.append({
            'id': mid,
            'senderEmail': s_e,
            'recipientEmail': r_e,
            'subject': subj,
            'body': text(m.get('body', ''), 5000),
            'attachments': attachments[:20],
            'deliveryStatus': m.get('deliveryStatus', 'delivered') if m.get('deliveryStatus') in ('delivered', 'failed') else 'delivered',
            'failureReason': text(m.get('failureReason', ''), 200),
            'isFriendDelivery': bool(m.get('isFriendDelivery', False)),
            'senderDeleted': bool(m.get('senderDeleted', False)),
            'recipientDeleted': bool(m.get('recipientDeleted', False)),
            'recipientStarred': bool(m.get('recipientStarred', False)),
            'acceptedCount': max(0, int(m.get('acceptedCount', 0))) if isinstance(m.get('acceptedCount', 0), int) else 0,
        })

    job = ImportJob.objects.create(
        owner=request.user,
        payload={
            'scope': 'full_site',
            'mode': mode,
            'accounts': normalized_accounts,
            'friendships': norm_friendships,
            'blocks': norm_blocks,
            'mails': norm_mails,
        },
        expires_at=timezone.now() + timedelta(hours=1),
    )

    warnings = []
    if new_count:
        warnings.append(f'将新建 {new_count} 个尚未存在的账户（不含原始登录密码；导入后请在「用户管理」中为其重置密码或发送恢复链接）')
    if mode == 'replace':
        warnings.append('当前选择「覆盖重建模式」：匹配到的已有账户的网站、分类和工作集将按备份重建（账号本身及登录密码不受影响）')
    elif dup_sites_total:
        warnings.append(f'合并模式下将自动跳过 {dup_sites_total} 条重复网址，不会覆盖各账户现有条目')

    return {
        'id': str(job.pk),
        'scope': 'full_site',
        'mode': mode,
        'totalAccounts': len(normalized_accounts),
        'existingAccounts': existing_count,
        'newAccounts': new_count,
        'totalSites': total_sites,
        'newSites': new_sites_total,
        'duplicateSites': dup_sites_total,
        'totalCategories': total_categories,
        'totalCollections': total_collections,
        'totalFriendships': len(norm_friendships),
        'totalMails': len(norm_mails),
        'accountsPreview': accounts_preview[:25],
        'warnings': warnings,
    }


@api(['POST'], admin=True, rate=10)
def admin_import_commit(request, pk):
    with transaction.atomic():
        job = owned(ImportJob, request.user, pk)
        if job.payload.get('scope') != 'full_site':
            raise ApiError('该预览任务不是全站导入任务', 'validation_error', 400)
        if job.result is not None:
            return job.result
        if job.expires_at <= timezone.now():
            raise ApiError('全站导入预览已过期，请重新上传文件', 'import_expired', 410)

        mode = job.payload.get('mode', 'merge')
        created_accounts = 0
        updated_accounts = 0
        imported_sites = 0
        skipped_sites = 0
        new_account_emails = []
        email_user_map = {}

        for acc in job.payload['accounts']:
            email = acc['email']
            user = User.objects.filter(Q(username__iexact=email) | Q(email__iexact=email)).first()
            if user is None:
                user = User(
                    username=email,
                    email=email,
                    first_name=acc['name'],
                    is_staff=acc['isAdmin'],
                    is_superuser=acc['isAdmin'],
                    is_active=acc['isActive'],
                )
                user.set_unusable_password()
                user.save()
                aid = acc.get('accountId')
                acc_theme = acc.get('theme') if acc.get('theme') in VALID_THEMES else 'light'
                if aid and not UserWorkspace.objects.filter(public_id=aid).exists():
                    UserWorkspace.objects.create(owner=user, public_id=uuid.UUID(aid), theme=acc_theme)
                ws = defaults(user)
                if ws.theme != acc_theme:
                    ws.theme = acc_theme
                    ws.save(update_fields=['theme'])
                created_accounts += 1
                new_account_emails.append(email)
            else:
                updated_accounts += 1
                if not user.first_name and acc['name']:
                    user.first_name = acc['name']
                    user.save(update_fields=['first_name'])
                ws = defaults(user)
                acc_theme = acc.get('theme')
                if mode == 'replace' and acc_theme in VALID_THEMES and ws.theme != acc_theme:
                    ws.theme = acc_theme
                    ws.save(update_fields=['theme'])
            email_user_map[email] = user

            if mode == 'replace':
                Site.objects.filter(owner=user).delete()
                Collection.objects.filter(owner=user).delete()
                Category.objects.filter(owner=user).delete()

            col_map = {}
            for col in acc['collections']:
                existing_col = Collection.objects.filter(owner=user, name=col['name']).first() if mode == 'merge' else None
                if existing_col:
                    col_map[col['id']] = str(existing_col.pk)
                else:
                    created_col = Collection.objects.create(owner=user, name=col['name'], description=col['description'])
                    col_map[col['id']] = str(created_col.pk)

            for cat_name in acc['categories']:
                Category.objects.get_or_create(owner=user, name=cat_name)

            for entry in acc['sites']:
                site_data = entry['data']
                urls = [ep['url'] for ep in site_data['endpoints']]
                if Endpoint.objects.filter(owner=user, url__in=urls).exists():
                    skipped_sites += 1
                    continue
                remapped = {**site_data, 'collections': [col_map.get(cid, cid) for cid in site_data['collections']]}
                saved = save_site(user, remapped)
                extra_fields = []
                if entry.get('visitCount', 0) > 0:
                    saved.visit_count = entry['visitCount']
                    extra_fields.append('visit_count')
                if entry.get('lastVisitedAt'):
                    dt = parse_datetime(entry['lastVisitedAt'])
                    if dt:
                        saved.last_visited_at = dt
                        extra_fields.append('last_visited_at')
                if extra_fields:
                    saved.save(update_fields=extra_fields)
                imported_sites += 1

        # 补充解析数据库中已存在但未在备份 accounts 中的用户，供好友/信件映射使用
        all_known = {u.email.lower(): u for u in User.objects.all()}
        all_known.update(email_user_map)

        imported_friendships = 0
        for f in job.payload.get('friendships', []):
            u1 = all_known.get(f['requesterEmail'])
            u2 = all_known.get(f['addresseeEmail'])
            if not u1 or not u2 or u1.pk == u2.pk:
                continue
            exists = Friendship.objects.filter(
                Q(requester=u1, addressee=u2) | Q(requester=u2, addressee=u1)
            ).exists()
            if not exists:
                Friendship.objects.create(requester=u1, addressee=u2, status=f['status'], note=f['note'])
                imported_friendships += 1

        for b in job.payload.get('blocks', []):
            u1 = all_known.get(b['ownerEmail'])
            u2 = all_known.get(b['blockedEmail'])
            if not u1 or not u2 or u1.pk == u2.pk:
                continue
            UserBlock.objects.get_or_create(owner=u1, blocked=u2, defaults={'reason': b['reason']})

        imported_mails = 0
        for m in job.payload.get('mails', []):
            s = all_known.get(m['senderEmail'])
            r = all_known.get(m['recipientEmail'])
            if not s or not r or s.pk == r.pk:
                continue
            mid = m.get('id')
            if mid and MailMessage.objects.filter(pk=mid).exists():
                continue
            kwargs = {
                'sender': s, 'recipient': r,
                'subject': m['subject'], 'body': m['body'],
                'attachments': m['attachments'],
                'delivery_status': m['deliveryStatus'],
                'failure_reason': m['failureReason'],
                'is_friend_delivery': m['isFriendDelivery'],
                'sender_deleted': m['senderDeleted'],
                'recipient_deleted': m['recipientDeleted'],
                'recipient_starred': m['recipientStarred'],
                'accepted_count': m['acceptedCount'],
            }
            if mid:
                kwargs['id'] = uuid.UUID(mid)
            MailMessage.objects.create(**kwargs)
            imported_mails += 1

        AuditEvent.objects.create(event='site_import', actor_id=request.user.pk)
        from workspace.social import create_notification
        create_notification(
            request.user, 'import_completed', '全站数据导入完成',
            f'全站导入已完成：新建 {created_accounts} 个账户，处理 {updated_accounts} 个已有账户，导入 {imported_sites} 个网站、{imported_mails} 封站内信。',
        )
        job.result = {
            'scope': 'full_site',
            'mode': mode,
            'createdAccounts': created_accounts,
            'updatedAccounts': updated_accounts,
            'importedSites': imported_sites,
            'skippedSites': skipped_sites,
            'importedFriendships': imported_friendships,
            'importedMails': imported_mails,
            'newAccountEmails': new_account_emails,
        }
        job.save(update_fields=['result'])
        return job.result
