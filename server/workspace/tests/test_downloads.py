import io
import json
import zipfile
from django.test import TestCase


class ExtensionDownloadTests(TestCase):
    def test_unknown_download_is_not_the_frontend(self):
        self.assertEqual(self.client.get('/downloads/not-a-download.zip').status_code, 404)
        self.assertEqual(self.client.get('/downloads/website-workspace-extension-0.0.1.zip').status_code, 404)

    def test_private_extension_routes_still_require_authentication(self):
        self.assertEqual(self.client.get('/api/extension/devices').status_code, 401)
        self.assertEqual(self.client.post('/api/extension/pairing-code').status_code, 401)

    def test_download_contains_loadable_extension_without_private_files(self):
        response = self.client.get('/downloads/website-workspace-extension.zip')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], 'application/zip')
        data = b''.join(response.streaming_content)
        response.close()
        import hashlib
        release = self.client.get('/api/extension/release').json()
        self.assertEqual(hashlib.sha256(data).hexdigest(), release['sha256'])
        self.assertEqual(len(data), release['sizeBytes'])
        versioned = self.client.head(f"/downloads/website-workspace-extension-{release['version']}.zip")
        self.assertEqual(versioned.status_code, 200)
        self.assertIn(f"extension-{release['version']}.zip", versioned['Content-Disposition'])
        versioned.close()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = archive.namelist()
            manifest = json.loads(archive.read('manifest.json'))
            self.assertEqual(manifest['manifest_version'], 3)
            self.assertEqual(manifest['version'], release['version'])
            self.assertIn('workspace-presence.js', names)
            self.assertEqual(manifest['optional_permissions'], ['bookmarks'])
            self.assertNotIn('bookmarks', manifest['permissions'])
            for name in ['bookmarks.html', 'bookmarks-page.js', 'bookmark-data.js', 'bookmark-engine.js']:
                self.assertIn(name, names)
            self.assertIn(manifest['background']['service_worker'], names)
            self.assertTrue(all(not name.startswith(('.env', 'tests/', 'node_modules/')) for name in names))

    def test_one_click_installers_and_store_metadata(self):
        from django.test import override_settings

        with override_settings(
            PUBLIC_URL='https://wumaoqian.top',
            EXTENSION_EDGE_STORE_URL='https://microsoftedge.microsoft.com/addons/detail/test',
            EXTENSION_CHROME_STORE_URL='http://insecure.example.com/ignored',
        ):
            rel = self.client.get('/api/extension/release').json()
            self.assertEqual(rel['stores']['edge'], 'https://microsoftedge.microsoft.com/addons/detail/test')
            self.assertEqual(rel['stores']['chrome'], '')
            self.assertEqual(rel['installers']['windows'], '/downloads/install-extension-windows.cmd')
            self.assertEqual(rel['installers']['macos'], '/downloads/install-extension-macos.command')

            win = self.client.get('/downloads/install-extension-windows.cmd?browser=chrome')
            self.assertEqual(win.status_code, 200)
            win_text = win.content.decode('utf-8')
            self.assertFalse(win.content.startswith(b'\xef\xbb\xbf'))
            self.assertIn('https://wumaoqian.top/downloads/website-workspace-extension.zip', win_text)
            self.assertIn(rel['sha256'], win_text)
            self.assertIn('edge://extensions', win_text)
            self.assertIn('chrome://extensions', win_text)
            self.assertIn('ego lite', win_text)
            # 必须先 pushd 再用纯 ASCII 相对文件名解压，禁止 tar.exe -C（Windows bsdtar -C 会把中文路径变成 ?? 导致解压失败）
            self.assertIn('pushd ', win_text)
            self.assertNotIn('tar.exe -xf "%TMP_ZIP%" -C', win_text)
            self.assertNotIn(' -C "', win_text)
            # 严禁在 Windows 批处理中使用 if (...) 括号块，防止含括号输出或目录名触发 cmd.exe 语法闪退
            for line in win_text.splitlines():
                stripped = line.strip().lower()
                if stripped.startswith('if '):
                    self.assertNotIn('(', stripped)
                    self.assertNotIn(')', stripped)

            mac = self.client.get('/downloads/install-extension-macos.command')
            self.assertEqual(mac.status_code, 200)
            mac_text = mac.content.decode('utf-8')
            self.assertIn('https://wumaoqian.top/downloads/website-workspace-extension.zip', mac_text)
            self.assertIn(rel['sha256'], mac_text)
