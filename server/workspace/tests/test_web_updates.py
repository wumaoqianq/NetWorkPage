import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from workspace import upgrade
from workspace.tests.base import ApiTest, PASSWORD


class WebUpdateApiTests(ApiTest):
    def test_download_candidates_order_and_mirror_fallback(self):
        url = 'https://github.com/wumaoqianq/NetWorkPage/releases/download/v1.12.0/release-manifest.json'
        with patch.dict(os.environ, {'RELEASE_DOWNLOAD_MIRRORS': 'https://gh-proxy.com/,http://insecure.example.com/', 'UPDATE_TEST_ENV': ''}, clear=False):
            cands = upgrade.download_candidates(url)
        # 显式 HTTPS 镜像优先，忽略非 HTTPS 镜像，再尝试 GitHub 直连与自动回退镜像
        self.assertEqual(cands[0], ('加速镜像', 'https://gh-proxy.com/' + url))
        self.assertTrue(all(u.startswith('https://') for _, u in cands))
        self.assertIn(('GitHub 直连', url), cands)

        calls = []

        def fake_download_once(cand_url, dest, max_bytes, timeout, **kwargs):
            calls.append((cand_url, timeout))
            if len(calls) == 1:
                raise TimeoutError('simulated direct timeout')
            Path(dest).write_bytes(b'ok-payload')
            return dest

        with tempfile.TemporaryDirectory() as td, \
                patch.dict(os.environ, {'RELEASE_DOWNLOAD_MIRRORS': '', 'UPDATE_TEST_ENV': ''}, clear=False), \
                patch.object(upgrade, '_download_once', side_effect=fake_download_once):
            out = Path(td) / 'manifest.json'
            upgrade._download(url, out, 1024, timeout=20, label='发布清单')
            self.assertEqual(out.read_bytes(), b'ok-payload')
            self.assertEqual(calls[0][0], url)
            self.assertLessEqual(calls[0][1], 12)
            self.assertTrue(calls[1][0].startswith('https://gh-proxy.com/'))
    @patch('workspace.updates.check_latest')
    @patch('workspace.upgrade.current_version', return_value='1.10.0')
    def test_only_admin_can_refresh_release_information(self, current, check):
        check.return_value = {'checkedAt': '2026-11-27T00:00:00Z', 'status': 'current'}
        self.client.force_login(self.b)
        self.assertEqual(self.send('/api/update/check').status_code, 403)
        check.assert_not_called()
        self.client.force_login(self.a)
        response = self.send('/api/update/check')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['upstream'], 'current')
        check.assert_called_once()

    @patch('workspace.update_requests.enqueue')
    @patch('workspace.update_requests.ready_for', return_value=True)
    @patch('workspace.update_requests.enabled', return_value=True)
    @patch('workspace.upgrade.is_maintenance', return_value=False)
    @patch('workspace.upgrade.current_version', return_value='1.10.0')
    @patch('workspace.updates.load_cache', return_value={'latest': {'version': '1.11.0'}})
    def test_apply_requires_selected_version_preflight_and_admin_password(self, cache, current, maintenance,
                                                                          enabled, ready, enqueue):
        url = '/api/update/request'
        payload = {'action': 'apply', 'version': '1.11.0', 'confirmation': '1.11.0'}
        self.assertEqual(self.send(url, payload).status_code, 403)
        ready.return_value = False
        self.assertEqual(self.send(url, {**payload, 'password': PASSWORD}).status_code, 409)
        ready.return_value = True
        self.assertEqual(self.send(url, {**payload, 'password': PASSWORD, 'version': '9.0.0'}).status_code, 409)
        enqueue.assert_not_called()
        response = self.send(url, {**payload, 'password': PASSWORD})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()['accepted'])
        enqueue.assert_called_once_with('apply', '1.11.0', '1.10.0')

    def test_available_update_notifies_admins_once_and_skips_regular_users(self):
        from workspace.management.commands import checkupdate
        from workspace.models import WorkspaceNotification

        releases = [{'version': '1.12.9', 'tag': 'v1.12.9', 'prerelease': False,
                     'url': 'https://github.com/wumaoqianq/NetWorkPage/releases/tag/v1.12.9',
                     'publishedAt': '2026-11-30T00:00:00Z'}]
        with patch('workspace.release_manifest.fetch_releases', return_value=releases), \
                patch.object(checkupdate, 'save_cache', side_effect=lambda p: p):
            res = checkupdate.check_latest('stable', '1.12.1', 'wumaoqianq/NetWorkPage')
            self.assertEqual(res['status'], 'update')
            # 二次检查同版本不重复推送
            checkupdate.check_latest('stable', '1.12.1', 'wumaoqianq/NetWorkPage')

        admin_notes = WorkspaceNotification.objects.filter(owner=self.a, kind='system_update', title='发现可用新版本 v1.12.9')
        self.assertEqual(admin_notes.count(), 1)
        self.assertEqual(WorkspaceNotification.objects.filter(owner=self.b, kind='system_update').count(), 0)

    def test_fetch_release_assets_uses_direct_download_urls_without_github_api(self):
        urls = []
        manifest = {
            'version': '1.15.3',
            'tag': 'v1.15.3',
            'assets': [
                {'kind': 'server', 'name': 'website-workspace-v1.15.3.tar.gz', 'bytes': 12, 'sha256': 'a' * 64},
                {'kind': 'extension', 'name': 'website-workspace-extension-1.13.0.zip', 'bytes': 12, 'sha256': 'b' * 64},
            ],
        }

        def fake_download(url, dest, max_bytes, **kwargs):
            urls.append(url)
            Path(dest).write_bytes(b'ok')
            return dest

        with tempfile.TemporaryDirectory() as td, \
                patch.object(upgrade, 'release_repo', return_value='wumaoqianq/NetWorkPage'), \
                patch.object(upgrade, 'public_key_pem', return_value=b'key'), \
                patch.object(upgrade, '_download', side_effect=fake_download), \
                patch('workspace.release_manifest.load_release_manifest', return_value=manifest), \
                patch('urllib.request.urlopen', side_effect=AssertionError('must not call api.github.com')):
            upgrade.fetch_release_assets('1.15.3', Path(td))

        self.assertEqual(urls, [
            'https://github.com/wumaoqianq/NetWorkPage/releases/download/v1.15.3/release-manifest.json',
            'https://github.com/wumaoqianq/NetWorkPage/releases/download/v1.15.3/release-manifest.json.sig',
            'https://github.com/wumaoqianq/NetWorkPage/releases/download/v1.15.3/website-workspace-v1.15.3.tar.gz',
        ])
