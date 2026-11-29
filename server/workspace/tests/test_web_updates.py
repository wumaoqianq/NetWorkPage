from unittest.mock import patch

from workspace.tests.base import ApiTest, PASSWORD


class WebUpdateApiTests(ApiTest):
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
