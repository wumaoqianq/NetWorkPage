"""检查是否有可用更新（只读，不动数据与服务）。"""
import json
import time
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from workspace import release_manifest, upgrade

CACHE_SECONDS = 6 * 60 * 60


def cache_path():
    return Path(settings.DATA_DIR) / 'update-cache.json'


def load_cache(*, track=None, current=None, repo=None):
    try:
        data = json.loads(cache_path().read_text(encoding='utf-8'))
        if (isinstance(data, dict) and data.get('track') == track and data.get('current') == current
                and data.get('repo') == repo and 0 <= time.time() - float(data.get('checkedAtEpoch', 0)) < CACHE_SECONDS):
            return data
    except (OSError, ValueError, TypeError):
        pass
    return None


def save_cache(payload):
    payload = dict(payload, checkedAtEpoch=time.time(),
                   checkedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))
    try:
        upgrade.atomic_json(cache_path(), payload)
    except OSError:
        pass
    return payload


def notify_update_available(current, track, latest, admins=None):
    """发现可用新版本时向启用中的管理员推送站内通知（按版本号去重，绝不刷屏）。"""
    version = (latest or {}).get('version')
    if not version or current == 'unknown':
        return
    try:
        from django.contrib.auth import get_user_model
        from workspace.models import WorkspaceNotification
        from workspace.social import create_notification

        title = f'发现可用新版本 v{version}'
        track_label = '预发布' if track == 'prerelease' else '稳定版'
        desc = f'当前版本 {current} 可在线升级至 v{version}（{track_label}轨道），点击「前往更新」完成安全预检并安装。'
        targets = admins if admins is not None else get_user_model().objects.filter(is_staff=True, is_active=True)
        for admin in targets:
            if not getattr(admin, 'is_staff', False) or not getattr(admin, 'is_active', False):
                continue
            if not WorkspaceNotification.objects.filter(owner=admin, kind='system_update', title=title).exists():
                create_notification(admin, 'system_update', title, desc)
    except Exception:
        pass


def sync_cached_update_notification(user):
    """基于本地更新缓存为管理员补齐可用新版本通知（纯本地只读缓存检查，零网络阻塞）。"""
    if not getattr(user, 'is_staff', False) or not getattr(user, 'is_active', False):
        return
    current = upgrade.current_version()
    if current == 'unknown':
        return
    track = upgrade.release_track()
    repo = upgrade.release_repo()
    cached = load_cache(track=track, current=current, repo=repo)
    if cached and cached.get('status') == 'update' and cached.get('latest'):
        notify_update_available(current, track, cached['latest'], admins=[user])


def check_latest(track, current, repo):
    try:
        releases = release_manifest.fetch_releases(repo)
        picked = release_manifest.pick_update(current, releases, track)
    except (OSError, ValueError) as exc:
        return save_cache({'status': 'unavailable', 'current': current, 'track': track, 'repo': repo,
                           'error': f'{type(exc).__name__}: {exc}'[:300]})
    result = save_cache({'status': 'update' if picked else 'current', 'current': current,
                         'track': track, 'repo': repo, 'latest': picked})
    if picked:
        notify_update_available(current, track, picked)
    return result


class Command(BaseCommand):
    help = '检查 GitHub Release 是否有可用更新（稳定轨道默认忽略预发布）'

    def add_arguments(self, parser):
        parser.add_argument('--track', choices=('stable', 'prerelease'),
                            default=upgrade.release_track())
        parser.add_argument('--refresh', action='store_true', help='忽略缓存重新检查')
        parser.add_argument('--json', action='store_true', help='输出 JSON')

    def handle(self, *args, **options):
        track = options['track']
        current = upgrade.current_version()
        repo = upgrade.release_repo()
        cached = None if options['refresh'] else load_cache(track=track, current=current, repo=repo)
        if current == 'unknown':
            raise CommandError('当前部署未配置版本目录，无法比较发布版本。')
        if cached:
            result = cached
            result['cached'] = True
        else:
            result = check_latest(track, current, repo)
            result['cached'] = False

        if options['json']:
            self.stdout.write(json.dumps(result, ensure_ascii=False, indent=2))
            return
        self.stdout.write(f'当前版本: {result.get("current")}  轨道: {track}')
        self.stdout.write(f'检查时间: {result.get("checkedAt")}'
                          f'{"（缓存）" if result.get("cached") else ""}')
        if result.get('status') == 'update':
            latest = result['latest']
            self.stdout.write(self.style.SUCCESS(
                f'可用版本: {latest["version"]} (tag {latest["tag"]})　发布: {latest.get("publishedAt", "")}'))
            self.stdout.write(f'发布说明: {latest.get("url", "")}')
            self.stdout.write(f'预检: manage.py upgrade --release-version {latest["version"]} --precheck')
        elif result.get('status') == 'current':
            self.stdout.write(self.style.SUCCESS('已是最新版本，无需升级。'))
        else:
            self.stdout.write(self.style.WARNING(
                f'上游暂不可用（不影响登录/收藏/同步）: {result.get("error", "")}'))
            raise CommandError('上游暂不可用')
