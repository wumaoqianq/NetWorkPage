"""Web 与可选 Debian 更新服务之间的固定请求协议。"""
import json
import os
import shutil
import stat
import tempfile
import time
from pathlib import Path

from workspace import release_manifest, upgrade

RUNTIME = Path('/run/website-workspace-update')
REQUEST_NAME = 'request.json'
READY_SECONDS = 1800


def inbox():
    return RUNTIME / 'inbox'


def enabled():
    try:
        return (os.name == 'posix' and RUNTIME.stat().st_uid == 0
                and not RUNTIME.stat().st_mode & 0o022 and os.access(inbox(), os.W_OK))
    except OSError:
        return False


def status():
    try:
        result = json.loads((RUNTIME / 'status.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        result = {}
    if (inbox() / REQUEST_NAME).exists():
        if result.get('phase') not in ('checking', 'applying'):
            return {'phase': 'queued'}
    return result


def ready_for(result, version, current):
    return (result.get('phase') == 'ready' and result.get('version') == version
            and result.get('current') == current
            and 0 <= time.time() - result.get('at', 0) < READY_SECONDS)


def enqueue(action, version, current):
    payload = {'action': action, 'version': version, 'current': current, 'at': time.time()}
    with tempfile.NamedTemporaryFile(mode='w', dir=inbox(), delete=False, encoding='utf-8') as stream:
        temporary = Path(stream.name)
        try:
            json.dump(payload, stream)
            stream.flush()
            os.fsync(stream.fileno())
            os.link(temporary, inbox() / REQUEST_NAME)
        finally:
            temporary.unlink(missing_ok=True)


def _read_request(directory, uid):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    descriptor = os.open(REQUEST_NAME, flags, dir_fd=directory)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != uid or not 1 <= info.st_size <= 1024:
            raise ValueError('更新请求文件无效')
        data = stream.read(1025)
    if len(data) > 1024:
        raise ValueError('更新请求文件过大')
    payload = json.loads(data)
    if (type(payload) is not dict or set(payload) != {'action', 'version', 'current', 'at'}
            or payload['action'] not in ('precheck', 'apply') or type(payload['at']) not in (int, float)
            or not 0 <= time.time() - payload['at'] < 600):
        raise ValueError('更新请求格式无效或已过期')
    for label in ('version', 'current'):
        value = payload[label]
        if not isinstance(value, str) or len(value) > 64:
            raise ValueError('更新版本无效')
        release_manifest.parse_version(value)
    return payload


def _write(phase, **details):
    upgrade.atomic_json(RUNTIME / 'status.json', {'phase': phase, 'at': time.time(), **details})


def _notify_admins(title, description):
    try:
        from django.contrib.auth import get_user_model
        from workspace.social import create_notification
        for admin in get_user_model().objects.filter(is_staff=True, is_active=True):
            create_notification(admin, 'system_update', title, description)
    except Exception:
        pass


def verified_cache(version):
    return RUNTIME / 'verified' / version


def _format_cleanup(cleanup):
    if not isinstance(cleanup, dict):
        return ''
    removed_releases = len(cleanup.get('removedReleases') or [])
    removed_temp = int(cleanup.get('removedTemp') or 0)
    reclaimed = int(cleanup.get('reclaimedBytes') or 0)
    if not removed_releases and not removed_temp:
        return ''
    parts = []
    if removed_releases:
        parts.append(f'{removed_releases} 个旧版本')
    if removed_temp:
        parts.append(f'{removed_temp} 处临时文件')
    size_text = f'（释放 {reclaimed / (1024 * 1024):.1f} MB）' if reclaimed >= 1024 * 1024 else ''
    return f'，已自动清理{"与".join(parts)}{size_text}'


def _has_verified_cache(version):
    cache_dir = verified_cache(version)
    if not cache_dir.is_dir():
        return False
    required = ('release-manifest.json', 'release-manifest.json.sig', f'website-workspace-v{version}.tar.gz')
    return all((cache_dir / name).is_file() for name in required)


def process():
    import pwd

    account = pwd.getpwnam('website-workspace')
    directory = os.open(inbox(), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    action, version, current = '', '', ''
    try:
        request = _read_request(directory, account.pw_uid)
        action, version, current = request['action'], request['version'], request['current']
        if current != upgrade.current_version() or upgrade.is_maintenance():
            raise ValueError('当前版本或维护状态已变化')
        previous = json.loads((RUNTIME / 'status.json').read_text(encoding='utf-8')) if action == 'apply' else {}
        if action == 'apply' and not ready_for(previous, version, current):
            raise ValueError('预检无效或已过期')
        phase = 'applying' if action == 'apply' else 'checking'
        _write(phase, version=version, current=current, message='正在校验最新发布信息…')
        track = upgrade.release_track()
        repo = upgrade.release_repo()
        # 优先刷新 GitHub Releases 列表；若国内网络直连 api.github.com 偶发超时，
        # 只要本地 30 分钟内的检查缓存已确认该目标版本，仍可直接走加速镜像下载并强制 Ed25519 验签。
        releases = None
        try:
            releases = release_manifest.fetch_releases(repo, timeout=12, retries=2)
        except Exception:  # noqa: BLE001
            from workspace.management.commands.checkupdate import load_cache
            cached_meta = load_cache(track=track, current=current, repo=repo) or {}
            cached_latest = cached_meta.get('latest') or {}
            checked_epoch = float(cached_meta.get('checkedAtEpoch') or 0)
            if not (cached_latest.get('version') == version and 0 <= time.time() - checked_epoch <= READY_SECONDS):
                raise
        if releases is not None:
            candidate = release_manifest.pick_update(current, releases, track)
            if not candidate or candidate['version'] != version:
                # 同步刷新本地更新缓存，避免前端一直停留在过期版本号上反复提交失败
                from workspace.management.commands.checkupdate import save_cache
                save_cache({'status': 'update' if candidate else 'current', 'current': current,
                            'track': track, 'repo': repo, 'latest': candidate})
                if candidate:
                    raise ValueError(f'发现更新版本 v{candidate["version"]}，页面已自动刷新，请重新点击「1. 安全预检」')
                raise ValueError('发布轨道的最新版本已变化，请重新点击「检查更新」')
        report = lambda msg: _write(phase, version=version, current=current, message=msg)
        if action == 'precheck':
            cache_root = RUNTIME / 'verified'
            shutil.rmtree(cache_root, ignore_errors=True)
            cache_root.mkdir(parents=True, exist_ok=True)
            try:
                os.chmod(cache_root, 0o700)
            except OSError:
                pass
            with upgrade.upgrade_lock():
                result = upgrade.precheck(version, save_assets_to=verified_cache(version), progress=report)
            _write('ready', version=version, current=current, extensionVersion=result['extensionVersion'],
                   message='签名与安装包预检已通过，现可点击「2. 执行在线升级」开始安装。')
        else:
            cached = verified_cache(version) if _has_verified_cache(version) else None
            result = upgrade.apply(version, asset_dir=cached, progress=report)
            shutil.rmtree(RUNTIME / 'verified', ignore_errors=True)
            cleanup_text = _format_cleanup((result or {}).get('cleanup'))
            _write('complete', version=version, current=current,
                   message=f'已从 {current} 成功升级至 {version}{cleanup_text}。')
            _notify_admins('系统在线更新已完成', f'工作台已从 {current} 成功升级至 {version}{cleanup_text}。')
    except FileNotFoundError as exc:
        if exc.filename != REQUEST_NAME:
            _write('failed', version=version, current=current, message='缺少更新所需文件，请检查服务器日志。')
            if action == 'apply':
                _notify_admins('系统在线更新失败', f'升级至 {version or "目标版本"} 未完成，请检查服务器日志。')
            raise
    except Exception as exc:
        detail = str(exc).strip().splitlines()[0][:180] if str(exc).strip() else ''
        msg = f'更新操作未完成：{detail}' if detail else '更新操作未完成，请查看最近阶段和服务器日志。'
        _write('failed', version=version, current=current, message=msg)
        if action == 'apply':
            _notify_admins('系统在线更新失败', f'升级至 {version or "目标版本"} 未完成：{detail or "请检查服务器日志与升级状态"}。')
        raise
    finally:
        if action == 'apply':
            shutil.rmtree(RUNTIME / 'verified', ignore_errors=True)
        try:
            os.unlink(REQUEST_NAME, dir_fd=directory)
        except FileNotFoundError:
            pass
        finally:
            os.close(directory)
