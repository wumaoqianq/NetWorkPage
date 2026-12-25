"""站内个人计划管理：严格按当前登录账号（owner）隔离，支持截止时间、子步骤、关联站点与周期重复。"""
import calendar
import uuid
from datetime import timedelta
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from workspace.http import api, body, owned, ApiError
from workspace.models import Plan, Site
from workspace.plan_files import plan_file_dto, purge_plan_attachments, sync_plan_attachments
from workspace.validation import text

MAX_PLANS = 1000
VALID_STATUSES = ('todo', 'doing', 'done')
VALID_PRIORITIES = ('high', 'medium', 'low')
VALID_RECURRENCES = ('none', 'daily', 'weekdays', 'weekly', 'monthly')


def _parse_due_at(value):
    if value is None or value == '':
        return None
    if not isinstance(value, str):
        raise ApiError('截止时间格式不正确')
    parsed = parse_datetime(value)
    if parsed is None or not 2000 <= parsed.year <= 2200:
        raise ApiError('截止时间须为有效的 2000 至 2200 年日期时间')
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return parsed


def _normalize_tags(value):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 12:
        raise ApiError('计划标签最多 12 个')
    out = []
    seen = set()
    for item in value:
        clean = text(item, 24, False)
        if clean and clean not in seen:
            seen.add(clean)
            out.append(clean)
    return out


def _normalize_subtasks(value):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 40:
        raise ApiError('子步骤最多 40 项')
    out = []
    seen_ids = set()
    for item in value:
        if not isinstance(item, dict):
            raise ApiError('子步骤格式不正确')
        title = text(item.get('title', ''), 160, True)
        raw_id = item.get('id')
        item_id = str(raw_id).strip()[:64] if isinstance(raw_id, str) and raw_id.strip() else uuid.uuid4().hex[:12]
        while item_id in seen_ids:
            item_id = uuid.uuid4().hex[:12]
        seen_ids.add(item_id)
        out.append({'id': item_id, 'title': title, 'done': bool(item.get('done', False))})
    return out


def _normalize_site_ids(user, value):
    """严格校验所有关联站点都归属于当前登录账号，杜绝跨账号引用。"""
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 10:
        raise ApiError('单条计划最多关联 10 个网站')
    parsed_ids = []
    for raw in value:
        if not isinstance(raw, str):
            raise ApiError('关联网站 ID 格式不正确')
        try:
            parsed_ids.append(uuid.UUID(raw))
        except ValueError:
            raise ApiError('关联网站 ID 无效')
    unique_ids = list(dict.fromkeys(parsed_ids))
    if not unique_ids:
        return []
    valid = set(Site.objects.filter(owner=user, pk__in=unique_ids).values_list('pk', flat=True))
    if len(valid) != len(unique_ids):
        raise ApiError('部分关联网站不存在或不属于当前账号')
    return [str(uid) for uid in unique_ids]


def _add_one_interval(dt, recurrence):
    if recurrence == 'daily':
        return dt + timedelta(days=1)
    if recurrence == 'weekdays':
        nxt = dt + timedelta(days=1)
        while nxt.weekday() >= 5:
            nxt += timedelta(days=1)
        return nxt
    if recurrence == 'weekly':
        return dt + timedelta(days=7)
    if recurrence == 'monthly':
        year = dt.year + (dt.month // 12)
        month = (dt.month % 12) + 1
        last_day = calendar.monthrange(year, month)[1]
        return dt.replace(year=year, month=month, day=min(dt.day, last_day))
    return dt


def compute_next_due(due_at, recurrence, now=None):
    """计算周期计划的下一期截止时间；若旧计划已逾期多日，自动推进到未来最近一期，避免刚生成就立刻过期。"""
    now = now or timezone.now()
    if recurrence not in VALID_RECURRENCES or recurrence == 'none':
        return None
    base = due_at
    if base is None:
        local_now = timezone.localtime(now)
        base = local_now.replace(hour=23, minute=59, second=0, microsecond=0)
    else:
        base = timezone.localtime(base)
    nxt = _add_one_interval(base, recurrence)
    guard = 0
    while nxt <= now and guard < 400:
        nxt = _add_one_interval(nxt, recurrence)
        guard += 1
    return nxt


def plan_dto(plan):
    ready_files = [a for a in plan.attachments.all() if a.status == 'ready']
    ready_files.sort(key=lambda item: item.created_at)
    return {
        'id': str(plan.pk),
        'title': plan.title,
        'description': plan.description,
        'status': plan.status,
        'priority': plan.priority,
        'dueAt': plan.due_at.isoformat() if plan.due_at else None,
        'recurrence': plan.recurrence,
        'tags': list(plan.tags or []),
        'subtasks': list(plan.subtasks or []),
        'siteIds': list(plan.site_ids or []),
        'attachments': [plan_file_dto(att) for att in ready_files],
        'pinned': bool(plan.pinned),
        'completedAt': plan.completed_at.isoformat() if plan.completed_at else None,
        'version': plan.version,
        'createdAt': plan.created_at.isoformat(),
        'updatedAt': plan.updated_at.isoformat(),
    }


def plan_counts_for(user, now=None):
    """汇总当前账号的计划计数，用于首屏导航角标与概览。"""
    now = now or timezone.now()
    active_qs = Plan.objects.filter(owner=user).exclude(status='done')
    active_count = active_qs.count()
    overdue_count = active_qs.filter(due_at__isnull=False, due_at__lt=now).count()
    return {
        'activePlanCount': active_count,
        'overduePlanCount': overdue_count,
    }


def _resolve_snooze_due(data, now=None):
    now = now or timezone.now()
    if data.get('dueAt'):
        due = _parse_due_at(data.get('dueAt'))
        if due is None:
            raise ApiError('请指定顺延后的截止时间')
        return due
    preset = data.get('preset', 'today')
    local_now = timezone.localtime(now)
    end_today = local_now.replace(hour=23, minute=59, second=0, microsecond=0)
    if preset == 'today':
        return end_today if end_today > now else end_today + timedelta(days=1)
    if preset == 'tomorrow':
        return end_today + timedelta(days=1)
    if preset == 'next_week':
        return end_today + timedelta(days=7)
    raise ApiError('不支持的顺延方式')


@api(['GET', 'POST'], rate=180)
def plans_collection(request):
    if request.method == 'GET':
        records = list(
            Plan.objects.filter(owner=request.user)
            .prefetch_related('attachments')
            .order_by('-pinned', 'due_at', '-created_at')[:MAX_PLANS]
        )
        now = timezone.now()
        active = [p for p in records if p.status != 'done']
        overdue = [p for p in active if p.due_at and p.due_at < now]
        return {
            'plans': [plan_dto(p) for p in records],
            'summary': {
                'total': len(records),
                'active': len(active),
                'overdue': len(overdue),
                'done': len(records) - len(active),
            },
            'serverNow': now.isoformat(),
        }

    data = body(request)
    title = text(data.get('title', ''), 160, True)
    description = text(data.get('description', ''), 4000, False)
    status = data.get('status', 'todo')
    if status not in VALID_STATUSES:
        raise ApiError('计划状态不正确')
    priority = data.get('priority', 'medium')
    if priority not in VALID_PRIORITIES:
        raise ApiError('优先级必须是高、中或低')
    recurrence = data.get('recurrence', 'none')
    if recurrence not in VALID_RECURRENCES:
        raise ApiError('重复周期格式不正确')
    due_at = _parse_due_at(data.get('dueAt'))
    tags = _normalize_tags(data.get('tags'))
    subtasks = _normalize_subtasks(data.get('subtasks'))
    site_ids = _normalize_site_ids(request.user, data.get('siteIds'))
    pinned = bool(data.get('pinned', False))
    completed_at = timezone.now() if status == 'done' else None

    with transaction.atomic():
        if Plan.objects.filter(owner=request.user).count() >= MAX_PLANS:
            raise ApiError('计划数量已达到上限，请先清理已完成的历史计划', 'plan_limit', 409)
        plan = Plan.objects.create(
            owner=request.user,
            title=title,
            description=description,
            status=status,
            priority=priority,
            due_at=due_at,
            recurrence=recurrence,
            tags=tags,
            subtasks=subtasks,
            site_ids=site_ids,
            pinned=pinned,
            completed_at=completed_at,
        )
        if 'attachmentIds' in data:
            sync_plan_attachments(request.user, plan, data.get('attachmentIds'))
    return {'plan': plan_dto(plan)}


@api(['GET', 'PATCH', 'DELETE'], rate=180)
def plan_detail(request, pk):
    plan = owned(Plan, request.user, pk)
    if request.method == 'GET':
        return {'plan': plan_dto(plan)}

    if request.method == 'DELETE':
        with transaction.atomic():
            purge_plan_attachments(plan)
            plan.delete()
        return {'deleted': True, 'id': str(pk)}

    data = body(request)
    update_fields = ['version', 'updated_at']
    if 'title' in data:
        plan.title = text(data.get('title', ''), 160, True)
        update_fields.append('title')
    if 'description' in data:
        plan.description = text(data.get('description', ''), 4000, False)
        update_fields.append('description')
    if 'status' in data:
        status = data.get('status')
        if status not in VALID_STATUSES:
            raise ApiError('计划状态不正确')
        if status == 'done' and plan.status != 'done':
            plan.completed_at = timezone.now()
            update_fields.append('completed_at')
        elif status != 'done' and plan.completed_at is not None:
            plan.completed_at = None
            update_fields.append('completed_at')
        plan.status = status
        update_fields.append('status')
    if 'priority' in data:
        priority = data.get('priority')
        if priority not in VALID_PRIORITIES:
            raise ApiError('优先级必须是高、中或低')
        plan.priority = priority
        update_fields.append('priority')
    if 'dueAt' in data:
        plan.due_at = _parse_due_at(data.get('dueAt'))
        update_fields.append('due_at')
    if 'recurrence' in data:
        recurrence = data.get('recurrence')
        if recurrence not in VALID_RECURRENCES:
            raise ApiError('重复周期格式不正确')
        plan.recurrence = recurrence
        update_fields.append('recurrence')
    if 'tags' in data:
        plan.tags = _normalize_tags(data.get('tags'))
        update_fields.append('tags')
    if 'subtasks' in data:
        plan.subtasks = _normalize_subtasks(data.get('subtasks'))
        update_fields.append('subtasks')
    if 'siteIds' in data:
        plan.site_ids = _normalize_site_ids(request.user, data.get('siteIds'))
        update_fields.append('site_ids')
    if 'pinned' in data:
        plan.pinned = bool(data.get('pinned'))
        update_fields.append('pinned')

    with transaction.atomic():
        if 'attachmentIds' in data:
            sync_plan_attachments(request.user, plan, data.get('attachmentIds'))
        plan.version += 1
        plan.save(update_fields=list(dict.fromkeys(update_fields)))
    return {'plan': plan_dto(plan)}


@api(['POST'], rate=180)
def plan_toggle(request, pk):
    """一键切换完成状态；若为周期计划且从未完成标为已完成，原子生成下一期计划。"""
    plan = owned(Plan, request.user, pk)
    data = body(request)
    target_done = bool(data['done']) if 'done' in data else (plan.status != 'done')
    next_plan = None
    now = timezone.now()

    with transaction.atomic():
        plan = Plan.objects.select_for_update().get(pk=plan.pk, owner=request.user)
        was_done = plan.status == 'done'
        if target_done and not was_done:
            plan.status = 'done'
            plan.completed_at = now
            plan.version += 1
            plan.save(update_fields=['status', 'completed_at', 'version', 'updated_at'])
            if plan.recurrence != 'none' and Plan.objects.filter(owner=request.user).count() < MAX_PLANS:
                next_due = compute_next_due(plan.due_at, plan.recurrence, now=now)
                reset_subtasks = [
                    {'id': uuid.uuid4().hex[:12], 'title': item.get('title', ''), 'done': False}
                    for item in (plan.subtasks or [])
                    if isinstance(item, dict) and item.get('title')
                ]
                next_plan = Plan.objects.create(
                    owner=request.user,
                    title=plan.title,
                    description=plan.description,
                    status='todo',
                    priority=plan.priority,
                    due_at=next_due,
                    recurrence=plan.recurrence,
                    tags=list(plan.tags or []),
                    subtasks=reset_subtasks,
                    site_ids=list(plan.site_ids or []),
                    pinned=plan.pinned,
                )
        elif not target_done and was_done:
            plan.status = 'todo'
            plan.completed_at = None
            plan.version += 1
            plan.save(update_fields=['status', 'completed_at', 'version', 'updated_at'])

    return {
        'plan': plan_dto(plan),
        'nextPlan': plan_dto(next_plan) if next_plan else None,
    }


@api(['POST'], rate=180)
def plan_snooze(request, pk):
    """快速顺延单条计划的截止时间。"""
    plan = owned(Plan, request.user, pk)
    data = body(request)
    new_due = _resolve_snooze_due(data)
    plan.due_at = new_due
    plan.version += 1
    plan.save(update_fields=['due_at', 'version', 'updated_at'])
    return {'plan': plan_dto(plan)}


@api(['POST'], rate=60)
def plans_snooze_overdue(request):
    """一键批量顺延当前账号所有未完成的已过期计划。"""
    data = body(request)
    now = timezone.now()
    new_due = _resolve_snooze_due(data, now=now)
    with transaction.atomic():
        qs = Plan.objects.filter(owner=request.user, due_at__isnull=False, due_at__lt=now).exclude(status='done')
        ids = list(qs.values_list('pk', flat=True))
        if ids:
            Plan.objects.filter(owner=request.user, pk__in=ids).update(
                due_at=new_due,
                version=F('version') + 1,
                updated_at=now,
            )
    updated = [plan_dto(p) for p in Plan.objects.filter(owner=request.user, pk__in=ids)]
    return {'updatedCount': len(updated), 'plans': updated}
