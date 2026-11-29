import json
import uuid
from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.utils import timezone

from workspace.models import Category, Collection, Device, Site
from workspace.http import digest

User = get_user_model()


class SocialMailAndVisitTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username='alice@example.com', email='alice@example.com', password='Password!123', first_name='Alice'
        )
        self.bob = User.objects.create_user(
            username='bob@example.com', email='bob@example.com', password='Password!123', first_name='Bob'
        )
        self.ca = Client()
        self.cb = Client()
        self.ca.force_login(self.alice)
        self.cb.force_login(self.bob)

    def _json(self, client, method, path, data=None, **extra):
        fn = getattr(client, method)
        if data is None:
            return fn(path, **extra)
        return fn(path, json.dumps(data), content_type='application/json', **extra)

    def test_visit_counting_frequency_and_history(self):
        res = self._json(self.ca, 'post', '/api/sites', {
            'name': '自建面板', 'kind': 'selfhosted',
            'endpoints': [{'id': 'ep1', 'label': '内网入口', 'url': 'https://panel.example.com', 'scope': '公网'}],
        })
        self.assertEqual(res.status_code, 200)
        site = res.json()
        self.assertEqual(site['stats']['visitCount'], 0)
        # Newly created site should trigger site_created notification
        notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'site_created' and '自建面板' in n['description'] for n in notes))

        for _ in range(3):
            v = self._json(self.ca, 'post', '/api/visits', {'siteId': site['id'], 'endpointId': 'ep1'})
            self.assertEqual(v.status_code, 200)
        data = v.json()
        self.assertEqual(data['stats']['visitCount'], 3)
        self.assertEqual(data['stats']['recentVisitCount'], 3)
        self.assertGreater(data['stats']['visitFrequency'], 0)
        self.assertIsNotNone(data['stats']['lastVisitedAt'])

        history = self.ca.get('/api/visits').json()['visits']
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]['siteId'], site['id'])
        self.assertEqual(history[0]['stats']['visitCount'], 3)

    def test_extension_v2_full_site_config_including_selfhosted_and_accounts(self):
        Category.objects.create(owner=self.alice, name='运维')
        col = Collection.objects.create(owner=self.alice, name='我的服务器')
        token = 'ext-token-full-config'
        Device.objects.create(
            owner=self.alice, name='Edge', token_hash=digest(token),
            auth_hash=self.alice.get_session_auth_hash(),
            expires_at=timezone.now() + timezone.timedelta(days=7),
            protocol_version=2,
        )
        res = self._json(self.ca, 'post', '/api/extension/v2/captures', {
            'clientCaptureId': str(uuid.uuid4()),
            'url': 'https://deploy.example.com/admin',
            'title': '部署控制台',
            'description': '自建集群面板',
            'purpose': '日常发布与监控',
            'notes': '仅内网维护',
            'category': '运维',
            'collectionIds': [str(col.pk)],
            'tags': ['k8s', '运维'],
            'aliases': ['集群', '发布台'],
            'kind': 'selfhosted',
            'endpointLabel': '主控入口',
            'homepageUrl': 'https://deploy.example.com/',
            'scope': '需 VPN',
            'pinned': True,
            'accounts': [{'label': '管理员', 'username': 'ops@example.com', 'method': '统一身份登录', 'notes': 'SSO'}],
        }, HTTP_AUTHORIZATION=f'Bearer {token}')
        self.assertEqual(res.status_code, 200, res.content)
        site_id = res.json()['site']['id']
        site = Site.objects.get(pk=site_id)
        self.assertEqual(site.payload['kind'], 'selfhosted')
        self.assertEqual(site.payload['aliases'], ['集群', '发布台'])
        self.assertEqual(site.payload['endpoints'][0]['label'], '主控入口')
        self.assertEqual(site.payload['endpoints'][0]['scope'], '需 VPN')
        self.assertEqual(site.payload['homepageUrl'], 'https://deploy.example.com/')
        self.assertEqual(site.payload['collections'], [str(col.pk)])
        self.assertEqual(len(site.payload['accounts']), 1)
        self.assertEqual(site.payload['accounts'][0]['username'], 'ops@example.com')

    def test_friends_mail_delivery_read_accept_and_blacklist(self):
        # 1. Alice creates a site & collection
        col = Collection.objects.create(owner=self.alice, name='研发常用', description='团队工具')
        site = self._json(self.ca, 'post', '/api/sites', {
            'name': '代码托管', 'purpose': '管理仓库', 'notes': '私人备注默认不分享',
            'collections': [str(col.pk)],
            'endpoints': [{'id': 'e1', 'label': '官网', 'url': 'https://git.example.com', 'scope': '公网'}],
        }).json()

        # 2. Non-friend direct mail by formal UUID accountId (raw integer rejected)
        bob_uuid = self.cb.get('/api/auth/session').json()['user']['accountId']
        alice_uuid = self.ca.get('/api/auth/session').json()['user']['accountId']
        self.assertNotEqual(bob_uuid, alice_uuid)
        uuid.UUID(bob_uuid)  # Must be a valid formal UUID
        reject_int = self._json(self.ca, 'post', '/api/mail', {
            'recipient': str(self.bob.pk), 'subject': '数字编号应拒绝', 'body': 'test',
        })
        self.assertEqual(reject_int.status_code, 404)

        send_res = self._json(self.ca, 'post', '/api/mail', {
            'recipient': bob_uuid,
            'subject': '分享给你一个好站',
            'body': '试试这个代码托管服务',
            'siteIds': [site['id']],
        })
        self.assertEqual(send_res.status_code, 200, send_res.content)
        self.assertTrue(send_res.json()['delivered'])
        mail_id = send_res.json()['mail']['id']
        self.assertFalse(send_res.json()['mail']['isFriendDelivery'])

        # Bob receives mail_received notification
        bob_notes = self.cb.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'mail_received' for n in bob_notes))

        # Bob reads mail -> Alice gets mail_viewed notification
        detail = self.cb.get(f'/api/mail/{mail_id}').json()['mail']
        self.assertIsNotNone(detail['readAt'])
        self.assertNotIn('notes', detail['attachments'][0])
        alice_notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'mail_viewed' for n in alice_notes))

        # Bob accepts attachment -> site added to Bob's library + Alice gets mail_accepted + Bob gets site_created
        acc = self._json(self.cb, 'post', f'/api/mail/{mail_id}/accept', {})
        self.assertEqual(acc.status_code, 200)
        self.assertEqual(acc.json()['importedCount'], 1)
        alice_notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'mail_accepted' for n in alice_notes))
        bob_notes = self.cb.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'site_created' for n in bob_notes))

        # 3. Friend request & accept by UUID
        fr = self._json(self.ca, 'post', '/api/friends/requests', {'target': bob_uuid, 'note': '你好'})
        self.assertEqual(fr.status_code, 200)
        req_id = fr.json()['id']
        resp = self._json(self.cb, 'post', f'/api/friends/requests/{req_id}/respond', {'action': 'accept'})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(self.ca.get('/api/friends').json()['friends']), 1)

        # 4. Bob blocks Alice by UUID -> removes friendship, blocks further mail and notifies Alice of failure
        blk = self._json(self.cb, 'post', '/api/blocks', {'target': alice_uuid, 'reason': '防骚扰'})
        self.assertEqual(blk.status_code, 200)
        self.assertEqual(len(self.ca.get('/api/friends').json()['friends']), 0)

        failed = self._json(self.ca, 'post', '/api/mail', {
            'recipient': bob_uuid, 'subject': '拉黑测试', 'body': '应失败',
        })
        self.assertEqual(failed.status_code, 200)
        self.assertFalse(failed.json()['delivered'])
        self.assertEqual(failed.json()['mail']['deliveryStatus'], 'failed')
        alice_notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'mail_failed' for n in alice_notes))
        # Bob's inbox should NOT contain the failed mail
        bob_inbox = self.cb.get('/api/mail?box=inbox').json()['messages']
        self.assertFalse(any(m['subject'] == '拉黑测试' for m in bob_inbox))

        # Mark all read works
        self._json(self.ca, 'post', '/api/notifications/read-all', {})
        self.assertEqual(self.ca.get('/api/notifications').json()['unreadCount'], 0)

    def test_external_events_emit_notifications(self):
        # Pairing + revoking extension device emits device_paired & device_revoked
        code = self._json(self.ca, 'post', '/api/extension/pairing-code', {}).json()['code']
        paired = self._json(Client(), 'post', '/api/extension/pair', {
            'code': code, 'name': 'Edge 笔记本', 'extensionVersion': '1.11.0', 'protocolVersion': 2,
        })
        self.assertEqual(paired.status_code, 200)
        dev_id = paired.json()['device']['id']
        notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'device_paired' and 'Edge 笔记本' in n['description'] for n in notes))

        rev = self._json(self.ca, 'delete', f'/api/extension/devices/{dev_id}')
        self.assertEqual(rev.status_code, 200)
        notes = self.ca.get('/api/notifications').json()['notifications']
        self.assertTrue(any(n['kind'] == 'device_revoked' and 'Edge 笔记本' in n['description'] for n in notes))

        # Creating & revoking public share emits share_created & share_revoked
        site = self._json(self.ca, 'post', '/api/sites', {
            'name': '分享测试站',
            'endpoints': [{'id': 'e1', 'label': '默认入口', 'url': 'https://share-note.example.com', 'scope': '公网'}],
        }).json()
        sh = self._json(self.ca, 'post', '/api/enhancements/shares', {'siteId': site['id'], 'expiresInDays': 3})
        self.assertEqual(sh.status_code, 200)
        share_id = sh.json()['id']
        self._json(self.ca, 'delete', f'/api/enhancements/shares/{share_id}')
        notes = self.ca.get('/api/notifications').json()['notifications']
        kinds = {n['kind'] for n in notes}
        self.assertIn('share_created', kinds)
        self.assertIn('share_revoked', kinds)
