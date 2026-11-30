"""身份建立、邀请码全生命周期、用户管理与安全恢复：使用 Django 密码校验、会话轮换与一次性散列令牌。"""
import secrets
from datetime import timedelta
from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.contrib.auth.password_validation import validate_password
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Count, Q
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from workspace.models import (
    SetupState, Invite, Device, PairingCode, RecoveryToken, AuditEvent,
    Site, Category, Collection, PreviewAsset, SiteIconAsset, OrphanedMedia,
)
from workspace.http import api, body, user_dto, digest, ApiError, VALID_THEMES
from workspace.validation import text, password_value
from workspace.library import defaults


def public_origin(request):
    configured = (settings.PUBLIC_URL or '').strip().rstrip('/')
    if configured:
        return configured
    return request.build_absolute_uri('/').rstrip('/')


def setup_required():
    return settings.SETUP_ENABLED and not User.objects.exists() and not SetupState.objects.filter(pk=1, completed=True).exists()


def local_setup_allowed(request):
    # 此调试便利模式同时要求显式开关、DEBUG 与真实回环来源，绝不相信转发头。
    return settings.DEBUG and settings.ALLOW_LOCAL_SETUP and request.META.get('REMOTE_ADDR') in ('127.0.0.1', '::1')


def create_user(data, admin=False):
    email = text(data.get('email', ''), 254, True).lower()
    validate_email(email)
    if User.objects.filter(Q(username__iexact=email) | Q(email__iexact=email)).exists():
        raise ApiError('该邮箱已被注册，请直接登录或更换其他邮箱', 'email_exists', 409)
    user = User(username=email, email=email, first_name=text(data.get('name', ''), 100), is_staff=admin, is_superuser=admin)
    password = password_value(data.get('password', ''))
    validate_password(password, user)
    user.set_password(password)
    user.save()
    defaults(user)
    return user


def invite_status(invite, now=None):
    now = now or timezone.now()
    if invite.revoked_at is not None:
        return 'revoked'
    if invite.used_count >= invite.max_uses or invite.used_at is not None:
        return 'used'
    if invite.expires_at <= now:
        return 'expired'
    return 'active'


def invite_dto(invite, now=None):
    now = now or timezone.now()
    status = invite_status(invite, now)
    remaining = 0 if status != 'active' else max(0, invite.max_uses - invite.used_count)
    return {
        'id': invite.pk,
        'codeHint': invite.code_hint or '旧版邀请码',
        'email': invite.email,
        'note': invite.note,
        'maxUses': invite.max_uses,
        'usedCount': invite.used_count,
        'remainingUses': remaining,
        'status': status,
        'createdAt': invite.created_at.isoformat() if invite.created_at else None,
        'expiresAt': invite.expires_at.isoformat(),
        'usedAt': invite.used_at.isoformat() if invite.used_at else None,
        'revokedAt': invite.revoked_at.isoformat() if invite.revoked_at else None,
        'createdBy': invite.created_by.first_name or invite.created_by.email if invite.created_by_id else '',
        'usedBy': invite.used_by.email if invite.used_by_id else '',
    }


def enriched_user_dto(user, counts=None):
    counts = counts or {}
    return {
        **user_dto(user),
        'isActive': user.is_active,
        'dateJoined': user.date_joined.isoformat() if user.date_joined else None,
        'lastLogin': user.last_login.isoformat() if user.last_login else None,
        'stats': {
            'sites': counts.get('sites', 0),
            'categories': counts.get('categories', 0),
            'collections': counts.get('collections', 0),
            'devices': counts.get('devices', 0),
        },
    }


@api(['GET'], public=True)
def session(request):
    return {'user': user_dto(request.user), 'setupRequired': setup_required(),
            'setupTokenRequired': not local_setup_allowed(request), 'csrfToken': get_token(request)}


@api(['POST'], public=True, rate=10)
def setup(request):
    data = body(request)
    if not local_setup_allowed(request) and (not settings.SETUP_TOKEN or not constant_time_compare(str(data.get('setupToken', '')), settings.SETUP_TOKEN)):
        raise ApiError('初始化凭证无效，请联系服务器管理员', 'setup_token_invalid', 403)
    # SQLite IMMEDIATE 事务在检查前获得写锁，第二个初始化请求只能看到已完成状态。
    with transaction.atomic():
        state, _ = SetupState.objects.get_or_create(pk=1)
        if not setup_required() or state.completed:
            raise ApiError('初始化已关闭或已经完成', 'setup_closed', 409)
        user = create_user(data, admin=True)
        state.completed = True
        state.save(update_fields=['completed'])
        AuditEvent.objects.create(event='setup_completed', actor_id=user.pk)
    login(request, user)
    return {'user': user_dto(user), 'csrfToken': get_token(request)}


@api(['POST'], public=True, rate=10)
def signin(request):
    data = body(request)
    email = text(data.get('email', ''), 254).lower()
    user = authenticate(request, username=email, password=password_value(data.get('password', '')))
    if not user:
        raise ApiError('邮箱或密码不正确，或账号已停用', 'invalid_credentials', 401)
    login(request, user)
    return {'user': user_dto(user), 'csrfToken': get_token(request)}


@api(['POST'])
def signout(request):
    logout(request)
    return {'user': None}


@api(['GET', 'PATCH', 'POST'], rate=60)
def preferences(request):
    ws = defaults(request.user)
    if request.method == 'GET':
        theme = ws.theme if ws.theme in VALID_THEMES else 'light'
        return {'theme': theme}
    data = body(request)
    theme = text(data.get('theme', ''), 24, True)
    if theme not in VALID_THEMES:
        raise ApiError('不支持的主题风格', 'invalid_theme', 400)
    if ws.theme != theme:
        ws.theme = theme
        ws.save(update_fields=['theme'])
    if hasattr(request.user, '_cached_workspace_profile'):
        delattr(request.user, '_cached_workspace_profile')
    return {'theme': ws.theme, 'user': user_dto(request.user)}


@api(['GET', 'POST'], admin=True, rate=30)
def invites(request):
    if request.method == 'GET':
        now = timezone.now()
        records = Invite.objects.select_related('created_by', 'used_by').order_by('-id')[:200]
        return {'invites': [invite_dto(item, now) for item in records]}

    data = body(request)
    email = text(data.get('email', ''), 254).lower()
    if email:
        validate_email(email)
    note = text(data.get('note', ''), 120)
    try:
        expires_days = int(data.get('expiresDays', 7))
        max_uses = int(data.get('maxUses', 1))
    except (TypeError, ValueError):
        raise ApiError('有效期或可用次数格式不正确')
    if not 1 <= expires_days <= 90:
        raise ApiError('有效期需在 1 到 90 天之间')
    if not 1 <= max_uses <= 50:
        raise ApiError('可用次数需在 1 到 50 次之间')
    if email and max_uses > 1:
        raise ApiError('绑定指定邮箱的邀请码只能使用 1 次')

    token = secrets.token_urlsafe(24)
    code_hint = f'{token[:6]}…{token[-4:]}'
    invite = Invite.objects.create(
        token_hash=digest(token),
        code_hint=code_hint,
        email=email,
        note=note,
        max_uses=max_uses,
        used_count=0,
        created_by=request.user,
        expires_at=timezone.now() + timedelta(days=expires_days),
    )
    AuditEvent.objects.create(event='invite_created', actor_id=request.user.pk, subject_id=invite.pk)
    return {
        **invite_dto(invite),
        'token': token,
        'url': public_origin(request) + '/?invite=' + token,
    }


@api(['POST', 'DELETE'], admin=True, rate=30)
def invite_revoke(request, pk):
    with transaction.atomic():
        invite = Invite.objects.filter(pk=pk).first()
        if not invite:
            raise ApiError('邀请码不存在', 'not_found', 404)
        if invite.revoked_at is None:
            invite.revoked_at = timezone.now()
            invite.save(update_fields=['revoked_at'])
            AuditEvent.objects.create(event='invite_revoked', actor_id=request.user.pk, subject_id=invite.pk)
    return {'invite': invite_dto(invite)}


def valid_invite(token):
    cleaned = text(token, 200)
    if not cleaned:
        raise ApiError('请填写邀请码或粘贴邀请链接', 'invite_invalid', 400)
    invite = Invite.objects.filter(token_hash=digest(cleaned)).first()
    if not invite:
        raise ApiError('邀请不存在、已使用或已过期', 'invite_invalid', 400)
    status = invite_status(invite)
    if status == 'revoked':
        raise ApiError('该邀请码已被管理员撤销', 'invite_invalid', 400)
    if status == 'used':
        raise ApiError('该邀请码已达到使用次数上限', 'invite_invalid', 400)
    if status == 'expired':
        raise ApiError('该邀请码已过期，请联系管理员重新生成', 'invite_invalid', 400)
    return invite


@api(['GET'], public=True, rate=30)
def invite_detail(request, token):
    invite = valid_invite(token)
    return {
        'valid': True,
        'email': invite.email,
        'note': invite.note,
        'maxUses': invite.max_uses,
        'usedCount': invite.used_count,
        'remainingUses': max(0, invite.max_uses - invite.used_count),
        'expiresAt': invite.expires_at.isoformat(),
    }


@api(['POST'], public=True, rate=10)
def register(request):
    data = body(request)
    with transaction.atomic():
        invite = valid_invite(data.get('token', data.get('inviteToken', '')))
        email = text(data.get('email', ''), 254).lower()
        if invite.email and invite.email != email:
            raise ApiError('邮箱与邀请绑定的邮箱不符')
        # 通过邀请码注册的用户始终为普通用户（无账号管理和全站管理权限）
        user = create_user(data, admin=False)
        invite.used_count += 1
        invite.used_by = user
        fields = ['used_count', 'used_by']
        if invite.used_count >= invite.max_uses:
            invite.used_at = timezone.now()
            fields.append('used_at')
        invite.save(update_fields=fields)
        AuditEvent.objects.create(event='user_registered', actor_id=user.pk, subject_id=invite.created_by_id)
        from workspace.social import create_notification
        create_notification(
            invite.created_by, 'invite_used', '邀请注册已完成',
            f'新用户 {user.first_name or user.email}（{user.email}）已使用你签发的邀请码完成注册。',
        )
        create_notification(
            user, 'welcome', '欢迎加入网站工作台',
            f'你的独立网站空间已就绪。可在「通信箱」中通过账号 ID 与好友或其他成员安全分享网站与工作集。',
        )
    login(request, user)
    return {'user': user_dto(user), 'csrfToken': get_token(request)}


def user_counts_map():
    now = timezone.now()
    sites = dict(Site.objects.values_list('owner_id').annotate(c=Count('id')).values_list('owner_id', 'c'))
    categories = dict(Category.objects.values_list('owner_id').annotate(c=Count('id')).values_list('owner_id', 'c'))
    collections = dict(Collection.objects.values_list('owner_id').annotate(c=Count('id')).values_list('owner_id', 'c'))
    devices = dict(
        Device.objects.filter(revoked_at=None, expires_at__gt=now)
        .values_list('owner_id').annotate(c=Count('id')).values_list('owner_id', 'c')
    )
    result = {}
    for uid in set(sites) | set(categories) | set(collections) | set(devices):
        result[uid] = {
            'sites': sites.get(uid, 0),
            'categories': categories.get(uid, 0),
            'collections': collections.get(uid, 0),
            'devices': devices.get(uid, 0),
        }
    return result


@api(['GET', 'POST'], admin=True, rate=30)
def users(request):
    if request.method == 'POST':
        data = body(request)
        is_admin = data.get('isAdmin', False)
        if not isinstance(is_admin, bool):
            raise ApiError('角色参数格式不正确')
        with transaction.atomic():
            user = create_user(data, admin=is_admin)
            AuditEvent.objects.create(event='user_created', actor_id=request.user.pk, subject_id=user.pk)
            from workspace.social import create_notification
            create_notification(
                user, 'welcome', '管理员已为你创建账号',
                '你的独立网站空间已开通，建议首次登录后前往「我的账号」修改个人登录密码。',
            )
        return {'user': enriched_user_dto(user, user_counts_map().get(user.pk))}

    counts = user_counts_map()
    all_users = list(User.objects.order_by('id')[:1000])
    now = timezone.now()
    active_invites = sum(1 for inv in Invite.objects.filter(revoked_at=None, used_at=None, expires_at__gt=now) if inv.used_count < inv.max_uses)
    return {
        'users': [enriched_user_dto(u, counts.get(u.pk)) for u in all_users],
        'summary': {
            'totalUsers': len(all_users),
            'activeUsers': sum(1 for u in all_users if u.is_active),
            'adminUsers': sum(1 for u in all_users if u.is_staff and u.is_active),
            'activeInvites': active_invites,
            'totalSites': Site.objects.count(),
        },
    }


@api(['PATCH', 'DELETE'], admin=True, rate=30)
def user_detail(request, pk):
    if request.method == 'DELETE':
        with transaction.atomic():
            user = User.objects.filter(pk=pk).first()
            if not user:
                raise ApiError('账号不存在', 'not_found', 404)
            if user.pk == request.user.pk:
                raise ApiError('不能删除当前登录的管理员账号', 'self_lockout', 409)
            if user.is_staff and user.is_active and User.objects.filter(is_active=True, is_staff=True).count() <= 1:
                raise ApiError('至少保留一个启用的管理员', 'last_admin', 409)
            revoke_sessions(user)
            # 登记待清理媒体文件，确保删除账号后不遗留孤儿磁盘文件
            media_keys = set()
            for p in PreviewAsset.objects.filter(owner=user).values_list('storage_key', 'thumbnail_key'):
                media_keys.update(k for k in p if k)
            for k in SiteIconAsset.objects.filter(owner=user).values_list('storage_key', flat=True):
                if k:
                    media_keys.add(k)
            for key in media_keys:
                OrphanedMedia.objects.get_or_create(storage_key=key)
            AuditEvent.objects.create(event='user_deleted', actor_id=request.user.pk, subject_id=user.pk)
            deleted_pk = user.pk
            user.delete()
        from workspace.avatars import delete_user_avatar_files
        delete_user_avatar_files(deleted_pk)
        return {'deleted': True, 'id': pk}

    data = body(request)
    with transaction.atomic():
        user = User.objects.filter(pk=pk).first()
        if not user:
            raise ApiError('账号不存在', 'not_found', 404)
        active = data.get('isActive', user.is_active)
        admin = data.get('isAdmin', user.is_staff)
        if not isinstance(active, bool) or not isinstance(admin, bool):
            raise ApiError('账号状态格式不正确')
        if user.pk == request.user.pk and (not active or not admin):
            raise ApiError('不能停用或移除自己的管理员身份', 'self_lockout', 409)
        if user.is_staff and user.is_active and (not active or not admin) and User.objects.filter(is_active=True, is_staff=True).count() <= 1:
            raise ApiError('至少保留一个启用的管理员', 'last_admin', 409)

        was_active, was_admin = user.is_active, user.is_staff
        update_fields = ['is_active', 'is_staff', 'is_superuser']
        user.is_active, user.is_staff, user.is_superuser = active, admin, admin
        if 'name' in data:
            new_name = text(data.get('name', ''), 100, True)
            user.first_name = new_name
            update_fields.append('first_name')
        user.save(update_fields=update_fields)

        if not active:
            Device.objects.filter(owner=user, revoked_at=None).update(revoked_at=timezone.now())
            PairingCode.objects.filter(owner=user, used_at=None).update(used_at=timezone.now())
            revoke_sessions(user)
        if was_admin != admin:
            AuditEvent.objects.create(event='user_role_changed', actor_id=request.user.pk, subject_id=user.pk)
            from workspace.social import create_notification
            create_notification(
                user, 'security_event', '账号角色已变更',
                f'管理员已将你的账号角色调整为「{"管理员" if admin else "普通用户"}」。',
            )
        if was_active != active or was_admin == admin:
            AuditEvent.objects.create(event='user_status_changed', actor_id=request.user.pk, subject_id=user.pk)
    return {'user': enriched_user_dto(user, user_counts_map().get(user.pk))}


@api(['POST'], admin=True, rate=20)
def user_revoke_sessions(request, pk):
    with transaction.atomic():
        user = User.objects.filter(pk=pk).first()
        if not user:
            raise ApiError('账号不存在', 'not_found', 404)
        if user.pk == request.user.pk:
            raise ApiError('请使用右上角退出登录来结束自己的当前会话', 'self_lockout', 409)
        revoked_devices = Device.objects.filter(owner=user, revoked_at=None).update(revoked_at=timezone.now())
        PairingCode.objects.filter(owner=user, used_at=None).update(used_at=timezone.now())
        revoked_sessions = revoke_sessions(user)
        AuditEvent.objects.create(event='sessions_revoked', actor_id=request.user.pk, subject_id=user.pk)
        from workspace.social import create_notification
        create_notification(
            user, 'security_event', '账号已被强制下线',
            '管理员已清理你的全部登录会话和浏览器扩展配对凭证，请重新登录。',
        )
    return {'ok': True, 'revokedSessions': revoked_sessions, 'revokedDevices': revoked_devices}


@api(['POST'], admin=True, rate=10)
def user_reset_password(request, pk):
    data = body(request)
    with transaction.atomic():
        user = User.objects.filter(pk=pk).first()
        if not user:
            raise ApiError('账号不存在', 'not_found', 404)
        if user.pk == request.user.pk:
            raise ApiError('修改自己的密码请前往「我的账号」', 'self_lockout', 409)
        change_password(user, data.get('password', ''))
        revoke_sessions(user)
        AuditEvent.objects.create(event='password_reset_by_admin', actor_id=request.user.pk, subject_id=user.pk)
    return {'ok': True}


def revoke_sessions(user):
    # 停用不能仅依赖 is_active；删除数据库会话，避免账号恢复后旧 cookie 重新生效。
    keys = []
    removed = 0
    for session_record in Session.objects.filter(expire_date__gt=timezone.now()).iterator(chunk_size=200):
        if str(session_record.get_decoded().get('_auth_user_id')) == str(user.pk):
            keys.append(session_record.session_key)
        if len(keys) >= 200:
            deleted, _ = Session.objects.filter(session_key__in=keys).delete()
            removed += deleted
            keys = []
    if keys:
        deleted, _ = Session.objects.filter(session_key__in=keys).delete()
        removed += deleted
    return removed


def change_password(user, password):
    password = password_value(password)
    validate_password(password, user)
    user.set_password(password)
    user.save(update_fields=['password'])
    Device.objects.filter(owner=user, revoked_at=None).update(revoked_at=timezone.now())
    PairingCode.objects.filter(owner=user, used_at=None).update(used_at=timezone.now())
    RecoveryToken.objects.filter(owner=user, used_at=None).update(used_at=timezone.now())
    AuditEvent.objects.create(event='password_changed', subject_id=user.pk)
    from workspace.social import create_notification
    create_notification(
        user, 'security_event', '账号密码已更新',
        '登录密码已修改，旧会话及已配对的浏览器扩展凭证已自动失效，请重新登录并配对设备。',
    )


@api(['POST'], rate=10)
def password(request):
    data = body(request)
    if not request.user.check_password(password_value(data.get('currentPassword', ''))):
        raise ApiError('当前密码不正确', 'invalid_credentials', 400)
    with transaction.atomic():
        change_password(request.user, data.get('password', ''))
    logout(request)
    return {'user': None}


def issue_recovery(user, actor_id=None, origin=''):
    token = secrets.token_urlsafe(32)
    RecoveryToken.objects.filter(owner=user, used_at=None).update(used_at=timezone.now())
    record = RecoveryToken.objects.create(owner=user, token_hash=digest(token), expires_at=timezone.now()+timedelta(minutes=15))
    AuditEvent.objects.create(event='recovery_issued', actor_id=actor_id, subject_id=user.pk)
    from workspace.social import create_notification
    create_notification(
        user, 'security_event', '已生成账号恢复链接',
        '管理员已为你的账号签发一次性密码恢复链接（15 分钟内有效）。',
    )
    base = (origin or settings.PUBLIC_URL or '').strip().rstrip('/')
    return {'token': token, 'expiresAt': record.expires_at.isoformat(),
            'url': base + '/?recover=' + token}


@api(['POST'], admin=True, rate=10)
def recovery_issue(request, pk):
    user = User.objects.filter(pk=pk).first()
    if not user:
        raise ApiError('账号不存在', 'not_found', 404)
    with transaction.atomic():
        return issue_recovery(user, request.user.pk, public_origin(request))


@api(['POST'], public=True, rate=10)
def recover(request):
    data = body(request)
    with transaction.atomic():
        record = RecoveryToken.objects.select_related('owner').filter(token_hash=digest(text(data.get('token', ''), 200)),
            used_at=None, expires_at__gt=timezone.now(), owner__is_active=True).first()
        if not record:
            raise ApiError('恢复令牌不存在、已使用或已过期', 'recovery_invalid', 400)
        change_password(record.owner, data.get('password', ''))
    logout(request)
    return {'user': None}


AUDIT_LABELS = {
    'setup_completed': '完成系统初始化',
    'invite_created': '签发邀请码',
    'invite_revoked': '撤销邀请码',
    'user_registered': '邀请码注册新用户',
    'user_created': '管理员直接创建用户',
    'user_status_changed': '更新用户账号状态/资料',
    'user_role_changed': '变更用户管理员权限',
    'user_deleted': '删除用户账号',
    'sessions_revoked': '强制下线用户会话与扩展',
    'password_changed': '修改账号密码',
    'password_reset_by_admin': '管理员重置用户密码',
    'recovery_issued': '生成账号恢复链接',
    'site_export': '导出全站数据',
    'site_import': '导入全站数据',
}


@api(['GET'], admin=True)
def audit_logs(request):
    events = list(AuditEvent.objects.order_by('-id')[:100])
    user_ids = {e.actor_id for e in events if e.actor_id} | {e.subject_id for e in events if e.subject_id}
    user_map = {u.pk: {'id': u.pk, 'email': u.email, 'name': u.first_name or u.email} for u in User.objects.filter(pk__in=user_ids)}
    items = []
    for e in events:
        items.append({
            'id': e.pk,
            'event': e.event,
            'label': AUDIT_LABELS.get(e.event, e.event),
            'actor': user_map.get(e.actor_id),
            'subject': user_map.get(e.subject_id),
            'subjectId': e.subject_id,
            'createdAt': e.created_at.isoformat(),
        })
    return {'events': items}
