import hashlib
import json
from urllib.parse import urlparse

from django.conf import settings
from django.http import FileResponse, HttpResponse
from workspace.http import ApiError, api


def _load_verified_release(version=None):
    root = (settings.BASE_DIR / 'extension').resolve()
    try:
        release = json.loads((root / 'release.json').read_text(encoding='utf-8'))
        if version and version != release['version']:
            raise ApiError('此版本的扩展包不在当前站点提供', 'extension_version_not_found', 404)
        entry = root / release['packagePath']
        path = entry.resolve()
        if not path.is_relative_to(root / 'dist') or not path.is_file() or entry.is_symlink():
            raise ValueError()
        if path.stat().st_size != release['sizeBytes']:
            raise ValueError()
        with path.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != release['sha256']:
                raise ValueError()
    except ApiError:
        raise
    except (OSError, ValueError, KeyError, TypeError):
        raise ApiError('扩展包或发行清单尚未准备好', 'extension_unavailable', 503)
    return release, path


def _public_origin(request):
    configured = str(getattr(settings, 'PUBLIC_URL', '') or '').strip().rstrip('/')
    if configured:
        parsed = urlparse(configured)
        if parsed.scheme in {'http', 'https'} and parsed.netloc:
            return f'{parsed.scheme}://{parsed.netloc}'
    scheme = 'https' if request.is_secure() else 'http'
    host = request.get_host()
    return f'{scheme}://{host}'


def _browser_choice(request):
    browser = str(request.GET.get('browser') or '').strip().lower()
    if browser == 'chrome':
        return 'chrome', 'chrome://extensions', 'Chrome'
    return 'edge', 'edge://extensions', 'Edge'


@api(['GET', 'HEAD'], public=True)
def extension_zip(request, version=None):
    _, path = _load_verified_release(version=version)
    response = FileResponse(
        path.open('rb'),
        as_attachment=True,
        filename=path.name,
        content_type='application/zip',
    )
    response['Cache-Control'] = 'no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api(['GET', 'HEAD'], public=True)
def installer_windows(request):
    release, _ = _load_verified_release()
    origin = _public_origin(request)
    browser_key, extensions_url, browser_name = _browser_choice(request)
    download_url = f'{origin}/downloads/website-workspace-extension.zip'
    version = str(release['version'])
    sha256 = str(release['sha256']).lower()
    launch_target = 'chrome' if browser_key == 'chrome' else 'msedge'

    lines = [
        '@echo off',
        'setlocal EnableExtensions',
        'chcp 65001 >nul',
        f'title 网站资源管理站 浏览器扩展安装/更新助手 v{version}',
        'echo ============================================================',
        f'echo   网站资源管理站 浏览器扩展安装/更新助手 (v{version})',
        'echo ============================================================',
        'echo.',
        f'set "DOWNLOAD_URL={download_url}"',
        f'set "EXPECTED_SHA={sha256}"',
        'set "INSTALL_DIR=%LOCALAPPDATA%\\WebsiteWorkspaceExtension"',
        'set "TMP_ZIP=%TEMP%\\website-workspace-extension-latest.zip"',
        'set "IS_UPDATE=0"',
        'if exist "%INSTALL_DIR%\\manifest.json" set "IS_UPDATE=1"',
        '',
        'echo [1/4] 正在从当前站点下载扩展包...',
        'curl.exe -fsSL --retry 2 -o "%TMP_ZIP%" "%DOWNLOAD_URL%"',
        'if errorlevel 1 (',
        '  echo [失败] 无法下载扩展包，请确认网络和站点访问正常。',
        '  pause',
        '  exit /b 1',
        ')',
        '',
        'echo [2/4] 正在校验 SHA-256 完整性...',
        'certutil -hashfile "%TMP_ZIP%" SHA256 | findstr /i /x "%EXPECTED_SHA%" >nul',
        'if errorlevel 1 (',
        '  del /q "%TMP_ZIP%" >nul 2>nul',
        '  echo [失败] 扩展包 SHA-256 校验未通过，已自动中止安装。',
        '  pause',
        '  exit /b 1',
        ')',
        '',
        'echo [3/4] 正在写入固定扩展目录: %INSTALL_DIR%',
        'if exist "%INSTALL_DIR%" rmdir /s /q "%INSTALL_DIR%"',
        'mkdir "%INSTALL_DIR%"',
        'tar.exe -xf "%TMP_ZIP%" -C "%INSTALL_DIR%"',
        'set "UNPACK_ERR=%ERRORLEVEL%"',
        'del /q "%TMP_ZIP%" >nul 2>nul',
        'if not "%UNPACK_ERR%"=="0" (',
        '  echo [失败] 解压扩展包失败，请检查目录权限。',
        '  pause',
        '  exit /b 1',
        ')',
        '',
        'echo [4/4] 已复制扩展目录路径到剪贴板。',
        'set /p="%INSTALL_DIR%"<nul | clip',
        'echo.',
        'if "%IS_UPDATE%"=="1" (',
        f'  echo 已完成原地覆盖更新！请在 {browser_name} 扩展页 ({extensions_url}) 点击刷新按钮即可生效。',
        ') else (',
        '  echo 已完成解包！首次安装只需 2 步：',
        f'  echo   1. 打开 {browser_name} 扩展管理页：{extensions_url} 并开启「开发人员模式」',
        '  echo   2. 点击「加载解压缩的扩展」，直接粘贴已复制的路径并选择文件夹：',
        '  echo      %INSTALL_DIR%',
        ')',
        'echo.',
        f'start "" {launch_target} "{extensions_url}" >nul 2>nul',
        'echo 完成后回到网页「设置 - 扩展与设备」点击「一键自动连接当前浏览器扩展」即可。',
        'pause',
        'endlocal',
    ]
    script = '\r\n'.join(lines) + '\r\n'
    response = HttpResponse(script.encode('utf-8'), content_type='text/plain; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="install-extension-windows-{version}.cmd"'
    response['Cache-Control'] = 'no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api(['GET', 'HEAD'], public=True)
def installer_macos(request):
    release, _ = _load_verified_release()
    origin = _public_origin(request)
    _, extensions_url, browser_name = _browser_choice(request)
    download_url = f'{origin}/downloads/website-workspace-extension.zip'
    version = str(release['version'])
    sha256 = str(release['sha256']).lower()

    lines = [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        '',
        f'DOWNLOAD_URL="{download_url}"',
        f'EXPECTED_SHA="{sha256}"',
        'if [ "$(uname -s)" = "Darwin" ]; then',
        '  INSTALL_DIR="$HOME/Library/Application Support/WebsiteWorkspaceExtension"',
        'else',
        '  INSTALL_DIR="$HOME/.local/share/WebsiteWorkspaceExtension"',
        'fi',
        'TMP_ZIP="$(mktemp -t website-workspace-extension.XXXXXX.zip)"',
        'trap \'rm -f "$TMP_ZIP"\' EXIT',
        'IS_UPDATE=0',
        'if [ -f "$INSTALL_DIR/manifest.json" ]; then IS_UPDATE=1; fi',
        '',
        'echo "============================================================"',
        f'echo "  网站资源管理站 浏览器扩展安装/更新助手 (v{version})"',
        'echo "============================================================"',
        'echo "[1/4] 正在从当前站点下载扩展包..."',
        'curl -fsSL --retry 2 -o "$TMP_ZIP" "$DOWNLOAD_URL"',
        '',
        'echo "[2/4] 正在校验 SHA-256 完整性..."',
        'if command -v shasum >/dev/null 2>&1; then',
        '  ACTUAL_SHA="$(shasum -a 256 "$TMP_ZIP" | awk \'{print $1}\')"',
        'else',
        '  ACTUAL_SHA="$(sha256sum "$TMP_ZIP" | awk \'{print $1}\')"',
        'fi',
        'if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then',
        '  echo "[失败] SHA-256 校验未通过，已中止安装。"',
        '  exit 1',
        'fi',
        '',
        'echo "[3/4] 正在写入固定扩展目录: $INSTALL_DIR"',
        'rm -rf "$INSTALL_DIR"',
        'mkdir -p "$INSTALL_DIR"',
        'unzip -qo "$TMP_ZIP" -d "$INSTALL_DIR"',
        '',
        'if command -v pbcopy >/dev/null 2>&1; then',
        '  printf "%s" "$INSTALL_DIR" | pbcopy',
        '  echo "[4/4] 已复制扩展目录路径到剪贴板。"',
        'else',
        '  echo "[4/4] 扩展目录：$INSTALL_DIR"',
        'fi',
        '',
        'if [ "$IS_UPDATE" = "1" ]; then',
        f'  echo "已完成原地覆盖更新！请在 {browser_name} 扩展页 ({extensions_url}) 点击刷新按钮即可生效。"',
        'else',
        f'  echo "首次安装：请打开 {browser_name} 扩展页 ({extensions_url})，开启开发者模式并加载目录：$INSTALL_DIR"',
        'fi',
        'if [ "$(uname -s)" = "Darwin" ]; then',
        '  open "$INSTALL_DIR" || true',
        'fi',
    ]
    script = '\n'.join(lines) + '\n'
    response = HttpResponse(script.encode('utf-8'), content_type='text/x-shellscript; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="install-extension-macos-{version}.command"'
    response['Cache-Control'] = 'no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
