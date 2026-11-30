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
    download_url = f'{origin}/downloads/website-workspace-extension.zip'
    version = str(release['version'])
    sha256 = str(release['sha256']).lower()

    # 只读扫描常见 Chromium 浏览器已加载的解压缩扩展目录，仅输出确实包含本扩展特征的目录路径。
    # 不含任何网络下载或策略绕过参数，纯本机 JSON 只读枚举。
    discover_ps = (
        "$ErrorActionPreference='SilentlyContinue';"
        "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);"
        "$roots=@("
        "(Join-Path $env:LOCALAPPDATA 'Microsoft\\Edge\\User Data'),"
        "(Join-Path $env:LOCALAPPDATA 'Google\\Chrome\\User Data'),"
        "(Join-Path $env:LOCALAPPDATA 'Chromium\\User Data'),"
        "(Join-Path $env:LOCALAPPDATA 'BraveSoftware\\Brave-Browser\\User Data'),"
        "(Join-Path $env:LOCALAPPDATA 'Vivaldi\\User Data')"
        ");"
        "$seen=New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase);"
        "foreach($r in $roots){"
        "if(!(Test-Path -LiteralPath $r)){continue};"
        "foreach($fn in @('Secure Preferences','Preferences')){"
        "Get-ChildItem -LiteralPath $r -Directory | ForEach-Object{"
        "$pf=Join-Path $_.FullName $fn;"
        "if(!(Test-Path -LiteralPath $pf)){return};"
        "try{$j=Get-Content -LiteralPath $pf -Raw -Encoding UTF8 | ConvertFrom-Json}catch{return};"
        "$s=$j.extensions.settings;if(!$s){return};"
        "foreach($p in $s.PSObject.Properties){"
        "$dir=$p.Value.path;if(!$dir -or !(Test-Path -LiteralPath $dir)){continue};"
        "$mf=Join-Path $dir 'manifest.json';if(!(Test-Path -LiteralPath $mf)){continue};"
        "$txt=Get-Content -LiteralPath $mf -Raw -Encoding UTF8;"
        "if(($txt -match 'workspace-presence\\.js') -or ($txt -match '网站工作台')){"
        "$full=[System.IO.Path]::GetFullPath($dir);"
        "if($seen.Add($full)){Write-Output $full}"
        "}}}}}"
    )

    lines = [
        '@echo off',
        'setlocal EnableExtensions DisableDelayedExpansion',
        'chcp 65001 >nul',
        f'title 网站资源管理站 浏览器扩展安装/更新助手 v{version}',
        'echo ============================================================',
        f'echo   网站资源管理站 浏览器扩展安装/更新助手 v{version}',
        'echo   支持 Edge / Chrome / ego lite 等全部 Chromium 内核浏览器',
        'echo ============================================================',
        'echo.',
        f'set "DOWNLOAD_URL={download_url}"',
        f'set "EXPECTED_SHA={sha256}"',
        'set "INSTALL_DIR=%LOCALAPPDATA%\\WebsiteWorkspaceExtension"',
        'set "ZIP_NAME=._ww_ext_pkg.zip"',
        'set "EXTRA_DIR=%~1"',
        'set "IS_UPDATE=0"',
        'set "SYNC_COUNT=0"',
        'if exist "%INSTALL_DIR%\\manifest.json" set "IS_UPDATE=1"',
        '',
        'if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"',
        'pushd "%INSTALL_DIR%"',
        'if errorlevel 1 goto :err_dir',
        '',
        'echo [1/4] 正在从当前站点下载最新扩展包...',
        'echo       %DOWNLOAD_URL%',
        'curl.exe -fSL --retry 2 -o "%ZIP_NAME%" "%DOWNLOAD_URL%" <nul',
        'if errorlevel 1 goto :err_download',
        '',
        'echo [2/4] 正在校验 SHA-256 完整性...',
        'certutil -hashfile "%ZIP_NAME%" SHA256 <nul | findstr /i /x "%EXPECTED_SHA%" >nul',
        'if errorlevel 1 goto :err_hash',
        '',
        'echo [3/4] 正在写入固定共享扩展目录: %INSTALL_DIR%',
        'tar.exe -xf "%ZIP_NAME%" <nul',
        'if errorlevel 1 goto :err_unpack',
        'popd',
        '',
        'echo [4/4] 正在自动检测本机 Edge / Chrome 等已加载的旧扩展目录并同步覆盖...',
        'set "PKG_FILE=%INSTALL_DIR%\\%ZIP_NAME%"',
        'set "LIST_FILE=%INSTALL_DIR%\\._ww_dirs.txt"',
        'del /q "%LIST_FILE%" >nul 2>nul',
        f'powershell -NoProfile -Command "& {{ {discover_ps} }}" > "%LIST_FILE%" 2>nul',
        'if not exist "%LIST_FILE%" goto :after_auto_sync',
        'for /f "usebackq delims=" %%D in ("%LIST_FILE%") do call :sync_target_dir "%%D"',
        'del /q "%LIST_FILE%" >nul 2>nul',
        '',
        ':after_auto_sync',
        'if not "%EXTRA_DIR%"=="" call :sync_target_dir "%EXTRA_DIR%"',
        '',
        'set /p="%INSTALL_DIR%"<nul | clip',
        'echo.',
        'echo ============================================================',
        'if "%IS_UPDATE%"=="1" goto :msg_update',
        f'echo   已完成解包 v{version}！固定共享目录已复制到剪贴板：',
        'echo   %INSTALL_DIR%',
        'echo.',
        'echo   首次安装（Edge / Chrome / ego lite 等均可统一加载这同一个目录）：',
        'echo     1. 在各浏览器地址栏打开扩展页并开启「开发人员模式」：',
        'echo        - Edge：edge://extensions',
        'echo        - Chrome / ego lite 等：chrome://extensions',
        'echo     2. 点击「加载解压缩的扩展」，按 Ctrl+V 粘贴路径并选择文件夹。',
        'echo   * 已同步额外旧扩展目录数量：%SYNC_COUNT%',
        'goto :menu',
        '',
        ':msg_update',
        f'echo   已完成原地覆盖更新至 v{version}！',
        'echo   固定共享目录：%INSTALL_DIR%（已复制到剪贴板）',
        'echo   已自动同步更新其他浏览器旧扩展目录：%SYNC_COUNT% 个',
        'echo.',
        'echo   现在请回到各浏览器扩展页点击「刷新/重新加载」立即生效：',
        'echo     - Edge：edge://extensions',
        'echo     - Chrome / ego lite 等：chrome://extensions',
        'echo.',
        'echo   提示：便携版浏览器（如 ego lite）若未自动扫到，可按下方 [4] 拖入旧目录覆盖。',
        '',
        ':menu',
        'echo ============================================================',
        'echo   [1] 打开 Edge 扩展管理页',
        'echo   [2] 打开 Chrome 扩展管理页',
        'echo   [3] 打开固定扩展目录（资源管理器）',
        'echo   [4] 手动同步其他旧目录（如 ego lite 等便携浏览器，支持直接拖入文件夹）',
        'echo   [0] 完成并退出',
        'echo.',
        'set "CHOICE="',
        'set /p "CHOICE=请选择操作编号 [0-4，默认 0 退出]: "',
        'if "%CHOICE%"=="1" goto :open_edge',
        'if "%CHOICE%"=="2" goto :open_chrome',
        'if "%CHOICE%"=="3" goto :open_dir',
        'if "%CHOICE%"=="4" goto :sync_custom',
        'goto :done',
        '',
        ':open_edge',
        'start "" msedge "edge://extensions" >nul 2>nul',
        'echo 已尝试打开 Edge 扩展页；若未自动跳转请手动在地址栏输入 edge://extensions',
        'echo.',
        'goto :menu',
        '',
        ':open_chrome',
        'start "" chrome "chrome://extensions" >nul 2>nul',
        'echo 已尝试打开 Chrome 扩展页；若未自动跳转请手动在地址栏输入 chrome://extensions',
        'echo.',
        'goto :menu',
        '',
        ':open_dir',
        'explorer "%INSTALL_DIR%"',
        'echo.',
        'goto :menu',
        '',
        ':sync_custom',
        'echo.',
        'echo 请把之前的旧扩展文件夹直接拖到本窗口，或粘贴完整路径后按回车（留空返回）：',
        'set "CUSTOM_DIR="',
        'set /p "CUSTOM_DIR=旧扩展目录路径: "',
        'if not defined CUSTOM_DIR goto :menu',
        'setlocal EnableDelayedExpansion',
        'set CLEAN=!CUSTOM_DIR:"=!',
        'if not defined CLEAN goto :sync_custom_cancel',
        'if not exist "!CLEAN!\\manifest.json" goto :err_custom',
        'copy /y "%PKG_FILE%" "!CLEAN!\\%ZIP_NAME%" >nul',
        'if errorlevel 1 goto :err_custom_unpack',
        'pushd "!CLEAN!"',
        'if errorlevel 1 goto :err_custom_unpack',
        'tar.exe -xf "%ZIP_NAME%" <nul',
        'set "EXT_ERR=!ERRORLEVEL!"',
        'del /q "%ZIP_NAME%" >nul 2>nul',
        'popd',
        'if not "!EXT_ERR!"=="0" goto :err_custom_unpack',
        f'echo [成功] 已原地覆盖旧目录至 v{version}: !CLEAN!',
        'echo 请回到对应浏览器扩展页点击「刷新/重新加载」即可生效！',
        'echo.',
        'endlocal',
        'goto :menu',
        '',
        ':sync_custom_cancel',
        'endlocal',
        'goto :menu',
        '',
        ':sync_target_dir',
        'set "TDIR=%~1"',
        'if not defined TDIR goto :eof',
        'if /i "%TDIR%"=="%INSTALL_DIR%" goto :eof',
        'if not exist "%TDIR%\\manifest.json" goto :eof',
        'copy /y "%PKG_FILE%" "%TDIR%\\%ZIP_NAME%" >nul',
        'if errorlevel 1 goto :eof',
        'pushd "%TDIR%"',
        'if errorlevel 1 goto :eof',
        'tar.exe -xf "%ZIP_NAME%" <nul',
        'set "SUB_ERR=%ERRORLEVEL%"',
        'del /q "%ZIP_NAME%" >nul 2>nul',
        'popd',
        'if not "%SUB_ERR%"=="0" goto :eof',
        'set /a SYNC_COUNT+=1',
        f'echo       [已同步更新 v{version}] %TDIR%',
        'goto :eof',
        '',
        ':err_custom',
        'echo [提示] 该目录内未找到 manifest.json，为避免误覆盖其他文件已跳过。',
        'echo 请确认选择的是包含 manifest.json 的扩展目录。',
        'echo.',
        'endlocal',
        'goto :menu',
        '',
        ':err_custom_unpack',
        'echo [失败] 写入该目录失败，请检查目录是否被占用或无写入权限。',
        'echo.',
        'endlocal',
        'goto :menu',
        '',
        ':err_dir',
        'echo.',
        'echo [失败] 无法进入扩展目录 %INSTALL_DIR%，请检查权限。',
        'pause',
        'exit /b 1',
        '',
        ':err_download',
        'del /q "%ZIP_NAME%" >nul 2>nul',
        'popd',
        'echo.',
        'echo [失败] 无法下载扩展包，请确认网络和站点访问正常。',
        'pause',
        'exit /b 1',
        '',
        ':err_hash',
        'del /q "%ZIP_NAME%" >nul 2>nul',
        'popd',
        'echo.',
        'echo [失败] 扩展包 SHA-256 校验未通过，已自动中止安装。',
        'pause',
        'exit /b 1',
        '',
        ':err_unpack',
        'del /q "%ZIP_NAME%" >nul 2>nul',
        'popd',
        'echo.',
        'echo [失败] 解压扩展包失败，请检查目录权限。',
        'pause',
        'exit /b 1',
        '',
        ':done',
        'del /q "%PKG_FILE%" >nul 2>nul',
        'del /q "%LIST_FILE%" >nul 2>nul',
        'echo.',
        'echo 完成后回到网页「设置 - 浏览器扩展」点击「一键自动连接当前浏览器扩展」即可。',
        'endlocal',
        'exit /b 0',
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
        f'echo "  网站资源管理站 浏览器扩展安装/更新助手 v{version}"',
        'echo "  支持 Edge / Chrome / ego lite 等 Chromium 内核浏览器"',
        'echo "============================================================"',
        'echo "[1/4] 正在从当前站点下载扩展包..."',
        'curl -fSL --retry 2 -o "$TMP_ZIP" "$DOWNLOAD_URL"',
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
        'echo "[3/4] 正在写入固定共享扩展目录: $INSTALL_DIR"',
        'mkdir -p "$INSTALL_DIR"',
        'unzip -qo "$TMP_ZIP" -d "$INSTALL_DIR"',
        '',
        'if [ "${1:-}" != "" ] && [ -f "$1/manifest.json" ]; then',
        '  echo "[附加] 正在同步覆盖指定旧目录: $1"',
        '  unzip -qo "$TMP_ZIP" -d "$1"',
        'fi',
        '',
        'if command -v pbcopy >/dev/null 2>&1; then',
        '  printf "%s" "$INSTALL_DIR" | pbcopy',
        '  echo "[4/4] 已复制固定共享目录路径到剪贴板。"',
        'else',
        '  echo "[4/4] 固定共享扩展目录：$INSTALL_DIR"',
        'fi',
        '',
        'if [ "$IS_UPDATE" = "1" ]; then',
        '  echo "已完成原地覆盖更新！请在各浏览器扩展页（edge://extensions 或 chrome://extensions）点击刷新按钮即可生效。"',
        'else',
        '  echo "首次安装：在 Edge / Chrome / ego lite 等浏览器的扩展页开启开发者模式，统一加载目录：$INSTALL_DIR"',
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
