"""管理员更新检查、受确认的安装请求及进度。"""
import os
from urllib.parse import urlsplit
from workspace import upgrade, update_requests
from workspace.http import ApiError, api, body
from workspace.management.commands.checkupdate import check_latest, load_cache, notify_update_available


@api(['GET'], admin=True)
def status(request):
    state = upgrade.read_state()
    payload = {
        'testEnvironment': os.environ.get('UPDATE_TEST_ENV') == '1',
        'currentVersion': upgrade.current_version(),
        'track': upgrade.release_track(),
        'repo': upgrade.release_repo(),
        'maintenance': upgrade.is_maintenance(),
        'lastUpgrade': {
            'stage': state.get('stage', ''),
            'target': state.get('target', ''),
            'previous': state.get('previous', ''),
            'updatedAt': state.get('updatedAt', ''),
            'writesReopened': bool(state.get('writesReopened')),
            'timerFailures': state.get('timerFailures', []),
            'cleanup': state.get('cleanup'),
        },
        'lastCheck': None,
        'available': None,
        'upstream': 'unknown',
        'canApply': update_requests.enabled(),
        'deploymentReason': ('本地开发环境没有安装版本号，仅提供界面和业务功能测试。'
                             if upgrade.current_version() == 'unknown' else
                             '此服务器尚未连接独立更新服务。' if not update_requests.enabled() else ''),
        'job': update_requests.status(),
        'commands': {
            'check': 'sudo /opt/website-workspace/current/.venv/bin/python /opt/website-workspace/current/scripts/manage_env.py --env-file /etc/website-workspace.env checkupdate --refresh',
        },
    }
    test_url = os.environ.get('UPDATE_TEST_URL', '')
    parsed = urlsplit(test_url)
    if parsed.scheme == 'http' and parsed.hostname in ('127.0.0.1', 'localhost') and not parsed.username and not parsed.password:
        payload['testUrl'] = test_url
    cached = load_cache(track=payload['track'], current=payload['currentVersion'], repo=payload['repo'])
    if cached:
        payload['lastCheck'] = cached.get('checkedAt')
        payload['upstream'] = cached.get('status', 'unknown')
        payload['available'] = cached.get('latest')
        if cached.get('status') == 'update' and cached.get('latest'):
            notify_update_available(payload['currentVersion'], payload['track'], cached['latest'], admins=[request.user])
    return payload


def _version_context():
    current = upgrade.current_version()
    if current == 'unknown':
        raise ApiError('当前部署没有版本目录，无法检查更新', 'update_unconfigured', 409)
    return upgrade.release_track(), current, upgrade.release_repo()


@api(['POST'], admin=True, rate=6)
def check(request):
    track, current, repo = _version_context()
    result = check_latest(track, current, repo)
    return {'checkedAt': result['checkedAt'], 'upstream': result['status'], 'available': result.get('latest')}


@api(['POST'], admin=True, rate=8)
def request_update(request):
    if not update_requests.enabled():
        raise ApiError('此部署尚未启用网页升级', 'update_unconfigured', 409)
    if upgrade.is_maintenance():
        raise ApiError('系统仍在维护中', 'maintenance', 409)
    data = body(request)
    action, version = data.get('action'), data.get('version')
    if action not in ('precheck', 'apply'):
        raise ApiError('不支持的更新操作')
    track, current, repo = _version_context()
    cached = load_cache(track=track, current=current, repo=repo)
    latest = (cached or {}).get('latest') or {}
    if not version or version != latest.get('version'):
        raise ApiError('可用版本已变化，请重新检查更新', 'update_stale', 409)
    if action == 'apply':
        password = data.get('password')
        if not isinstance(password, str) or len(password) > 256 or not request.user.check_password(password):
            raise ApiError('当前管理员密码不正确', 'invalid_password', 403)
        if data.get('confirmation') != version or not update_requests.ready_for(update_requests.status(), version, current):
            raise ApiError('请先预检并确认当前目标版本', 'update_not_ready', 409)
    try:
        update_requests.enqueue(action, version, current)
    except FileExistsError as exc:
        raise ApiError('已有更新操作正在执行', 'update_busy', 409) from exc
    except OSError as exc:
        raise ApiError('更新服务暂不可用，请检查部署', 'update_unavailable', 503) from exc
    return {'accepted': True, 'version': version}
