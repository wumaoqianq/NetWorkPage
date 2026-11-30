import tempfile
from datetime import timedelta
from pathlib import Path
from django.contrib.auth.models import User
from django.test import Client, override_settings
from django.utils import timezone

from workspace.http import account_id_of
from workspace.mail_files import cache_file_path, cleanup_expired_mail_files
from workspace.models import MailFileAttachment, UserBlock
from workspace.tests.base import ApiTest, PASSWORD


class MailFileAttachmentTests(ApiTest):
    def _upload_file(self, name, payload, chunk_size=5):
        init = self.send('/api/mail/files/init', {'name': name, 'size': len(payload), 'mime': 'application/octet-stream'})
        self.assertEqual(init.status_code, 200)
        fid = init.json()['file']['id']
        offset = 0
        while offset < len(payload):
            part = payload[offset:offset + chunk_size]
            resp = self.client.post(f'/api/mail/files/{fid}/chunk?offset={offset}', data=part, content_type='application/octet-stream')
            self.assertEqual(resp.status_code, 200)
            offset = resp.json()['uploadedBytes']
        # 幂等重传第一片不报错
        retry = self.client.post(f'/api/mail/files/{fid}/chunk?offset=0', data=payload[:min(chunk_size, len(payload))], content_type='application/octet-stream')
        self.assertEqual(retry.status_code, 200)
        done = self.send(f'/api/mail/files/{fid}/complete', {})
        self.assertEqual(done.status_code, 200)
        return done.json()['file']

    def test_size_limits_and_filename_sanitization(self):
        with tempfile.TemporaryDirectory() as cache_dir:
            with override_settings(MAIL_ATTACHMENT_CACHE_DIR=Path(cache_dir)):
                # 超过 2.5 GiB 拒绝
                over = int(2.5 * 1024 * 1024 * 1024) + 1
                self.assertEqual(self.send('/api/mail/files/init', {'name': 'huge.iso', 'size': over}).status_code, 413)
                # 0 字节拒绝
                self.assertEqual(self.send('/api/mail/files/init', {'name': 'empty.txt', 'size': 0}).status_code, 400)
                # 路径穿越文件名被清洗
                ok = self.send('/api/mail/files/init', {'name': '../../etc/passwd.zip', 'size': 10})
                self.assertEqual(ok.status_code, 200)
                self.assertEqual(ok.json()['file']['name'], 'passwd.zip')
                # 取消草稿立刻删盘
                fid = ok.json()['file']['id']
                key = MailFileAttachment.objects.get(pk=fid).storage_key
                self.assertTrue((Path(cache_dir) / key).is_file())
                self.assertEqual(self.send(f'/api/mail/files/{fid}', method='delete').status_code, 200)
                self.assertFalse((Path(cache_dir) / key).exists())

    def test_chunk_upload_send_range_download_acl_and_24h_expiry_cleanup(self):
        with tempfile.TemporaryDirectory() as cache_dir:
            with override_settings(MAIL_ATTACHMENT_CACHE_DIR=Path(cache_dir), MAIL_ATTACHMENT_TTL_HOURS=24):
                content = b'0123456789ABCDEF-hello-world-binary-payload!'
                uploaded = self._upload_file('演示资料.zip', content, chunk_size=11)
                fid = uploaded['id']
                self.assertEqual(uploaded['status'], 'ready')
                self.assertFalse(uploaded['expired'])

                # 发信附带文件附件
                sent = self.send('/api/mail', {
                    'recipient': account_id_of(self.b),
                    'subject': '请查收压缩包附件',
                    'body': '',
                    'fileAttachmentIds': [fid],
                })
                self.assertEqual(sent.status_code, 200)
                self.assertTrue(sent.json()['delivered'])
                mail_id = sent.json()['mail']['id']
                self.assertEqual(sent.json()['mail']['fileCount'], 1)

                # 收件人读信与完整下载 + Range 断点续传下载
                self.client.force_login(self.b)
                detail = self.client.get(f'/api/mail/{mail_id}').json()['mail']
                self.assertEqual(len(detail['files']), 1)
                dl_url = detail['files'][0]['downloadUrl']

                full_resp = self.client.get(dl_url)
                self.assertEqual(full_resp.status_code, 200)
                self.assertEqual(full_resp['Content-Type'], 'application/octet-stream')
                self.assertEqual(full_resp['X-Content-Type-Options'], 'nosniff')
                self.assertIn('attachment;', full_resp['Content-Disposition'])
                self.assertEqual(b''.join(full_resp.streaming_content), content)

                part_resp = self.client.get(dl_url, HTTP_RANGE='bytes=4-15')
                self.assertEqual(part_resp.status_code, 206)
                self.assertEqual(part_resp['Content-Range'], f'bytes 4-15/{len(content)}')
                self.assertEqual(b''.join(part_resp.streaming_content), content[4:16])

                # 第三方用户无权下载
                stranger = User.objects.create_user(username='outsider@example.com', email='outsider@example.com', password=PASSWORD)
                c_out = Client()
                c_out.force_login(stranger)
                self.assertEqual(c_out.get(dl_url).status_code, 404)

                # 模拟超过 24 小时缓存过期并触发清理
                att = MailFileAttachment.objects.get(pk=fid)
                disk_path = cache_file_path(att.storage_key)
                self.assertTrue(disk_path.is_file())
                att.expires_at = timezone.now() - timedelta(minutes=1)
                att.save(update_fields=['expires_at'])

                # 顺带放一个无引用孤儿文件验证一起清掉
                orphan = Path(cache_dir) / 'orphan-stale.bin'
                orphan.write_bytes(b'junk')

                gc = cleanup_expired_mail_files()
                self.assertGreaterEqual(gc['cleanedFiles'], 2)
                self.assertFalse(disk_path.exists())
                self.assertFalse(orphan.exists())

                # 过期后下载返回 410，信件详情标记 expired=True
                self.assertEqual(self.client.get(dl_url).status_code, 410)
                expired_detail = self.client.get(f'/api/mail/{mail_id}').json()['mail']
                self.assertTrue(expired_detail['files'][0]['expired'])
                self.assertEqual(expired_detail['files'][0]['downloadUrl'], '')

    def test_blocked_delivery_purges_cached_attachment_immediately(self):
        with tempfile.TemporaryDirectory() as cache_dir:
            with override_settings(MAIL_ATTACHMENT_CACHE_DIR=Path(cache_dir)):
                UserBlock.objects.create(owner=self.b, blocked=self.a, reason='屏蔽')
                uploaded = self._upload_file('blocked.bin', b'secret-bytes', chunk_size=6)
                fid = uploaded['id']
                key = MailFileAttachment.objects.get(pk=fid).storage_key
                self.assertTrue((Path(cache_dir) / key).is_file())
                res = self.send('/api/mail', {
                    'recipient': account_id_of(self.b),
                    'subject': '被拦截的附件信',
                    'fileAttachmentIds': [fid],
                })
                self.assertEqual(res.status_code, 200)
                self.assertFalse(res.json()['delivered'])
                self.assertFalse((Path(cache_dir) / key).exists())
