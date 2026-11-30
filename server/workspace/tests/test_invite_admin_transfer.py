from django.contrib.auth.models import User
from django.test import Client
from workspace.models import Site, MailMessage, Friendship
from workspace.http import account_id_of
from workspace.tests.base import ApiTest, PASSWORD


class InviteAdminAndFullSiteTransferTests(ApiTest):
    def test_invite_lifecycle_multi_use_revoke_isolation_and_mail(self):
        # 绑定邮箱不允许超过 1 次使用
        self.assertEqual(
            self.send('/api/auth/invites', {'email': 'bound@example.com', 'maxUses': 3}).status_code,
            400,
        )
        # 生成可用 2 次的团队邀请码
        created = self.send('/api/auth/invites', {'note': '研发组', 'expiresDays': 14, 'maxUses': 2}).json()
        self.assertIn('token', created)
        self.assertTrue(created['url'].endswith('/?invite=' + created['token']))
        self.assertEqual(created['maxUses'], 2)
        self.assertEqual(created['status'], 'active')

        detail = self.client.get('/api/auth/invites/' + created['token']).json()
        self.assertTrue(detail['valid'])
        self.assertEqual(detail['remainingUses'], 2)
        self.assertEqual(detail['note'], '研发组')

        # 管理员先收藏一条私有站，用于验证新注册用户看不到
        self.site(name='管理员私有站', url='https://admin-only.example.com')

        # 用户 1 使用邀请码注册
        c1 = Client()
        r1 = c1.post(
            '/api/auth/register',
            data={'token': created['token'], 'name': '新成员甲', 'email': 'member1@example.com', 'password': PASSWORD},
            content_type='application/json',
        )
        self.assertEqual(r1.status_code, 200)
        u1 = r1.json()['user']
        self.assertFalse(u1['isAdmin'])
        self.assertTrue(r1.json().get('csrfToken'))

        # 重复邮箱注册返回 409 email_exists
        r_dup = Client().post(
            '/api/auth/register',
            data={'token': created['token'], 'name': '重复', 'email': 'member1@example.com', 'password': PASSWORD},
            content_type='application/json',
        )
        self.assertEqual(r_dup.status_code, 409)
        self.assertEqual(r_dup.json()['code'], 'email_exists')

        # 新用户数据完全独立，无法看到管理员站点，且无任何管理权限
        self.assertEqual(c1.get('/api/workspace').json()['sites'], [])
        self.assertEqual(c1.get('/api/auth/users').status_code, 403)
        self.assertEqual(c1.get('/api/auth/invites').status_code, 403)
        self.assertEqual(c1.get('/api/auth/audit-logs').status_code, 403)
        self.assertEqual(c1.get('/api/admin/exports').status_code, 403)
        self.assertEqual(c1.post('/api/admin/imports/preview', data={}, content_type='application/json').status_code, 403)

        # 新用户可正常通过通信箱给管理员发信件
        admin_aid = account_id_of(self.a)
        mail_resp = c1.post(
            '/api/mail',
            data={'recipient': admin_aid, 'subject': '你好管理员', 'body': '通过邀请码注册成功并来打招呼'},
            content_type='application/json',
        )
        self.assertEqual(mail_resp.status_code, 200)
        self.assertEqual(MailMessage.objects.filter(recipient=self.a).count(), 1)

        # 用户 2 使用同一个 2 次邀请码注册，用完后第 3 次被拒
        c2 = Client()
        r2 = c2.post(
            '/api/auth/register',
            data={'token': created['token'], 'name': '新成员乙', 'email': 'member2@example.com', 'password': PASSWORD},
            content_type='application/json',
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(
            Client().post(
                '/api/auth/register',
                data={'token': created['token'], 'name': '新成员丙', 'email': 'member3@example.com', 'password': PASSWORD},
                content_type='application/json',
            ).status_code,
            400,
        )

        # 新建邀请码后撤销，撤销后立即不可查询/注册
        inv2 = self.send('/api/auth/invites', {'note': '待撤销'}).json()
        rev = self.send(f"/api/auth/invites/{inv2['id']}/revoke")
        self.assertEqual(rev.status_code, 200)
        self.assertEqual(rev.json()['invite']['status'], 'revoked')
        self.assertEqual(self.client.get('/api/auth/invites/' + inv2['token']).status_code, 400)

        # 邀请列表包含状态统计
        listed = self.client.get('/api/auth/invites').json()['invites']
        statuses = {item['id']: item['status'] for item in listed}
        self.assertEqual(statuses[created['id']], 'used')
        self.assertEqual(statuses[inv2['id']], 'revoked')

    def test_admin_user_management_full_operations(self):
        # 直接创建用户
        created = self.send('/api/auth/users', {
            'name': '直接开户', 'email': 'direct@example.com', 'password': PASSWORD, 'isAdmin': False,
        })
        self.assertEqual(created.status_code, 200)
        uid = created.json()['user']['id']
        self.assertFalse(created.json()['user']['isAdmin'])

        # 用户列表含总览与统计
        listing = self.client.get('/api/auth/users').json()
        self.assertGreaterEqual(listing['summary']['totalUsers'], 3)

        # 改名与提权/降权
        patched = self.send(f'/api/auth/users/{uid}', {'name': '新昵称', 'isAdmin': True}, 'patch')
        self.assertEqual(patched.status_code, 200)
        self.assertEqual(patched.json()['user']['name'], '新昵称')
        self.assertTrue(patched.json()['user']['isAdmin'])

        # 强制下线清理会话与设备
        u_obj = User.objects.get(pk=uid)
        c_u = Client()
        c_u.force_login(u_obj)
        self.assertEqual(c_u.get('/api/workspace').status_code, 200)
        kick = self.send(f'/api/auth/users/{uid}/revoke-sessions')
        self.assertEqual(kick.status_code, 200)
        self.assertEqual(c_u.get('/api/workspace').status_code, 401)

        # 管理员重置密码
        new_pwd = 'Reset!Admin$99281'
        reset = self.send(f'/api/auth/users/{uid}/reset-password', {'password': new_pwd})
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(
            Client().post('/api/auth/login', data={'email': 'direct@example.com', 'password': new_pwd}, content_type='application/json').status_code,
            200,
        )

        # 不能删除自己
        self.assertEqual(self.send(f'/api/auth/users/{self.a.pk}', method='delete').status_code, 409)

        # 删除普通/其他账号
        deleted = self.send(f'/api/auth/users/{uid}', method='delete')
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(User.objects.filter(pk=uid).exists())

        # 审计日志可读
        logs = self.client.get('/api/auth/audit-logs').json()['events']
        events = {e['event'] for e in logs}
        self.assertIn('user_created', events)
        self.assertIn('user_role_changed', events)
        self.assertIn('sessions_revoked', events)
        self.assertIn('password_reset_by_admin', events)
        self.assertIn('user_deleted', events)

    def test_admin_full_site_export_and_import_merge_and_replace(self):
        # 准备双账户数据 + 好友 + 站内信
        self.site(name='A 的网站', url='https://site-a.example.com')
        self.client.force_login(self.b)
        self.site(name='B 的网站', url='https://site-b.example.com')
        # 普通用户无法导出全站，但可以导出本账户
        self.assertEqual(self.client.get('/api/admin/exports').status_code, 403)
        own_export = self.client.get('/api/exports').json()
        self.assertEqual(own_export['scope'], 'account')
        self.assertEqual(len(own_export['sites']), 1)

        # 切回管理员导出全站
        self.client.force_login(self.a)
        Friendship.objects.create(requester=self.a, addressee=self.b, status='accepted', note='同事')
        MailMessage.objects.create(sender=self.a, recipient=self.b, subject='全站导出测试信', body='正文内容')

        full = self.client.get('/api/admin/exports').json()
        self.assertEqual(full['version'], 2)
        self.assertEqual(full['scope'], 'full_site')
        self.assertEqual(full['summary']['accounts'], 2)
        self.assertEqual(full['summary']['sites'], 2)
        self.assertEqual(full['summary']['friendships'], 1)
        self.assertEqual(full['summary']['mails'], 1)
        # 绝不导出密码哈希
        self.assertNotIn('password', str(full['accounts']))

        # 个人导入入口应拒绝全站备份文件
        self.assertEqual(
            self.send('/api/imports/preview', {'format': 'json', 'content': full}).status_code,
            400,
        )

        # 删除用户 B（模拟迁移/灾备恢复场景）并验证全站合并导入重建 B 与其网站、好友、信件
        b_email = self.b.email
        b_aid = account_id_of(self.b)
        self.b.delete()
        self.assertFalse(User.objects.filter(email=b_email).exists())

        prev = self.send('/api/admin/imports/preview', {'content': full, 'mode': 'merge'}).json()
        self.assertEqual(prev['newAccounts'], 1)
        self.assertEqual(prev['existingAccounts'], 1)
        self.assertEqual(prev['newSites'], 1)
        self.assertEqual(prev['duplicateSites'], 1)

        committed = self.send(f"/api/admin/imports/{prev['id']}/commit").json()
        self.assertEqual(committed['createdAccounts'], 1)
        self.assertEqual(committed['importedSites'], 1)
        self.assertEqual(committed['importedFriendships'], 1)
        self.assertEqual(committed['importedMails'], 1)

        restored_b = User.objects.get(email=b_email)
        self.assertFalse(restored_b.has_usable_password())
        self.assertEqual(account_id_of(restored_b), b_aid)
        self.assertEqual(Site.objects.filter(owner=restored_b).count(), 1)
        self.assertEqual(Friendship.objects.count(), 1)
        self.assertEqual(MailMessage.objects.count(), 1)

        # 验证覆盖重建模式（replace）
        self.site(name='A 的额外站', url='https://extra-a.example.com')
        self.assertEqual(Site.objects.filter(owner=self.a).count(), 2)
        prev_rep = self.send('/api/admin/imports/preview', {'content': full, 'mode': 'replace'}).json()
        self.assertEqual(prev_rep['mode'], 'replace')
        self.assertEqual(prev_rep['newSites'], 2)
        self.send(f"/api/admin/imports/{prev_rep['id']}/commit")
        self.assertEqual(Site.objects.filter(owner=self.a).count(), 1)

    def test_account_theme_persists_per_user_and_survives_cross_device_and_export(self):
        # 默认主题为 light
        self.assertEqual(self.client.get('/api/auth/session').json()['user']['theme'], 'light')
        # 非法主题名拒绝
        self.assertEqual(self.send('/api/auth/preferences', {'theme': 'unknown-theme'}, 'patch').status_code, 400)
        # 账户 A 设置 cyber 主题
        res_a = self.send('/api/auth/preferences', {'theme': 'cyber'}, 'patch')
        self.assertEqual(res_a.status_code, 200)
        self.assertEqual(res_a.json()['user']['theme'], 'cyber')
        # 模拟新设备登录账户 A，主题跟随账户自动为 cyber
        device2 = Client()
        login_a = device2.post('/api/auth/login', data={'email': self.a.email, 'password': PASSWORD}, content_type='application/json')
        self.assertEqual(login_a.status_code, 200)
        self.assertEqual(login_a.json()['user']['theme'], 'cyber')
        # 账户 B 设置 sakura，与账户 A 完全隔离
        self.client.force_login(self.b)
        self.assertEqual(self.client.get('/api/auth/session').json()['user']['theme'], 'light')
        self.assertEqual(self.send('/api/auth/preferences', {'theme': 'sakura'}, 'patch').status_code, 200)
        self.assertEqual(self.client.get('/api/auth/session').json()['user']['theme'], 'sakura')
        self.assertEqual(device2.get('/api/auth/session').json()['user']['theme'], 'cyber')
        # 全站导出与恢复保留各账户主题
        self.client.force_login(self.a)
        full = self.client.get('/api/admin/exports').json()
        themes_by_email = {acc['email']: acc['theme'] for acc in full['accounts']}
        self.assertEqual(themes_by_email[self.a.email], 'cyber')
        self.assertEqual(themes_by_email[self.b.email], 'sakura')
        b_email = self.b.email
        self.b.delete()
        prev = self.send('/api/admin/imports/preview', {'content': full, 'mode': 'merge'}).json()
        self.send(f"/api/admin/imports/{prev['id']}/commit")
        restored_b = User.objects.get(email=b_email)
        c_b = Client()
        c_b.force_login(restored_b)
        self.assertEqual(c_b.get('/api/auth/session').json()['user']['theme'], 'sakura')

    def test_mail_share_preserves_and_clones_site_logo_and_screenshot(self):
        import tempfile
        from pathlib import Path
        from django.test import override_settings
        from django.utils import timezone
        from workspace.models import SiteIconAsset, PreviewAsset
        from workspace.icons import publish_icon
        from workspace.media import publish_images

        with tempfile.TemporaryDirectory() as media_dir:
            with override_settings(MEDIA_ROOT=Path(media_dir)):
                site_dto = self.site(name='带图分享站', url='https://with-media.example.com')
                src_site = Site.objects.get(pk=site_dto['id'])
                icon_key = publish_icon(self.a.pk, b'RIFF0000WEBPVP8 mailicon')
                SiteIconAsset.objects.create(
                    owner=self.a, site=src_site, storage_key=icon_key,
                    mime='image/webp', width=64, height=64, bytes=24, source_url='https://with-media.example.com',
                )
                keys = publish_images(self.a.pk, {
                    'full': {'content': b'RIFF0000WEBPVP8 mailfull'},
                    'thumb': {'content': b'RIFF0000WEBPVP8 mailthumb'},
                })
                PreviewAsset.objects.create(
                    owner=self.a, site=src_site, storage_key=keys['full'], thumbnail_key=keys['thumb'],
                    mime='image/webp', width=960, height=540, bytes=24, thumbnail_bytes=25,
                    source_endpoint_id='ep1', source_url='https://with-media.example.com', page_kind='page',
                    captured_at=timezone.now(), source_fingerprint='fp-mail',
                )
                sent = self.send('/api/mail', {
                    'recipient': account_id_of(self.b),
                    'subject': '分享带Logo和截图的站点',
                    'body': '请查收',
                    'siteIds': [str(src_site.pk)],
                })
                self.assertEqual(sent.status_code, 200)
                mail_id = sent.json()['mail']['id']

                # 收件人查看信件，看到 Logo 与截图预览 URL 且不泄露 sourceSiteId
                self.client.force_login(self.b)
                detail = self.client.get(f'/api/mail/{mail_id}').json()['mail']
                att = detail['attachments'][0]
                self.assertNotIn('sourceSiteId', att)
                self.assertTrue(att['presentation']['icon']['present'])
                self.assertTrue(att['presentation']['preview']['present'])
                self.assertEqual(b''.join(self.client.get(att['presentation']['icon']['url']).streaming_content), b'RIFF0000WEBPVP8 mailicon')
                self.assertEqual(b''.join(self.client.get(att['presentation']['preview']['fullUrl']).streaming_content), b'RIFF0000WEBPVP8 mailfull')

                # 第三方用户无法访问该信件媒体
                stranger = User.objects.create_user(username='stranger@example.com', email='stranger@example.com', password=PASSWORD)
                c_stranger = Client()
                c_stranger.force_login(stranger)
                self.assertEqual(c_stranger.get(att['presentation']['icon']['url']).status_code, 404)

                # 收件人一键收入网站库：Logo 与截图被独立复制到收件人名下
                accepted = self.send(f'/api/mail/{mail_id}/accept', {})
                self.assertEqual(accepted.status_code, 200)
                self.assertEqual(accepted.json()['importedCount'], 1)
                copied_site = Site.objects.get(owner=self.b)
                copied_icon = SiteIconAsset.objects.get(owner=self.b, site=copied_site)
                copied_prev = PreviewAsset.objects.get(owner=self.b, site=copied_site)
                self.assertNotEqual(copied_icon.storage_key, icon_key)
                self.assertNotEqual(copied_prev.storage_key, keys['full'])
                ws_sites = self.client.get('/api/workspace').json()['sites']
                self.assertTrue(ws_sites[0]['presentation']['icon']['present'])
                self.assertTrue(ws_sites[0]['presentation']['preview']['present'])
