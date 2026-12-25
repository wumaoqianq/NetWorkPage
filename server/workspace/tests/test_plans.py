import io
import tempfile
from datetime import timedelta
from pathlib import Path
from django.test import override_settings
from django.utils import timezone
from PIL import Image
from workspace.models import Plan, PlanAttachment
from workspace.plan_files import attachment_path
from workspace.tests.base import ApiTest


class PlanManagementTests(ApiTest):
    def test_plan_crud_and_site_linking(self):
        site = self.site('https://example.com/ops')
        due = (timezone.now() + timedelta(hours=6)).isoformat()

        created = self.send('/api/plans', {
            'title': '检查服务器备份日志',
            'description': '确认昨晚全量备份成功',
            'priority': 'high',
            'dueAt': due,
            'recurrence': 'weekly',
            'tags': ['运维', '服务器', '运维'],
            'subtasks': [{'title': '检查空间', 'done': True}, {'title': '校验摘要', 'done': False}],
            'siteIds': [site['id']],
            'pinned': True,
        })
        self.assertEqual(created.status_code, 200)
        plan = created.json()['plan']
        self.assertEqual(plan['title'], '检查服务器备份日志')
        self.assertEqual(plan['tags'], ['运维', '服务器'])
        self.assertEqual(len(plan['subtasks']), 2)
        self.assertEqual(plan['siteIds'], [site['id']])
        self.assertTrue(plan['pinned'])

        listing = self.client.get('/api/plans')
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(len(listing.json()['plans']), 1)
        self.assertEqual(listing.json()['summary']['active'], 1)

        updated = self.send(f"/api/plans/{plan['id']}", {
            'status': 'doing',
            'priority': 'medium',
            'pinned': False,
        }, method='patch')
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()['plan']['status'], 'doing')
        self.assertFalse(updated.json()['plan']['pinned'])

        deleted = self.send(f"/api/plans/{plan['id']}", {}, method='delete')
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(Plan.objects.filter(owner=self.a).count(), 0)

    def test_strict_multi_user_isolation(self):
        site_a = self.site('https://example.com/private-a')
        overdue_due = (timezone.now() - timedelta(days=2)).isoformat()
        plan_a = self.send('/api/plans', {
            'title': '账号 A 的私有计划',
            'dueAt': overdue_due,
            'siteIds': [site_a['id']],
        }).json()['plan']

        # 切换到账号 B
        self.client.force_login(self.b)
        self.assertEqual(self.client.get('/api/plans').json()['plans'], [])
        self.assertEqual(self.client.get(f"/api/plans/{plan_a['id']}").status_code, 404)
        self.assertEqual(self.send(f"/api/plans/{plan_a['id']}", {'title': '篡改'}, method='patch').status_code, 404)
        self.assertEqual(self.send(f"/api/plans/{plan_a['id']}/toggle", {'done': True}).status_code, 404)
        self.assertEqual(self.send(f"/api/plans/{plan_a['id']}/snooze", {'preset': 'today'}).status_code, 404)
        self.assertEqual(self.send(f"/api/plans/{plan_a['id']}", {}, method='delete').status_code, 404)

        # 账号 B 不能越权关联账号 A 的网站
        bad_link = self.send('/api/plans', {
            'title': '越权引用测试',
            'siteIds': [site_a['id']],
        })
        self.assertEqual(bad_link.status_code, 400)

        # 账号 B 批量顺延不能影响账号 A 的过期计划
        snooze_b = self.send('/api/plans/snooze-overdue', {'preset': 'today'})
        self.assertEqual(snooze_b.status_code, 200)
        self.assertEqual(snooze_b.json()['updatedCount'], 0)
        plan_a_db = Plan.objects.get(pk=plan_a['id'])
        self.assertLess(plan_a_db.due_at, timezone.now())

    def test_recurring_plan_toggle_generates_future_next_occurrence(self):
        past_due = (timezone.now() - timedelta(days=3)).isoformat()
        created = self.send('/api/plans', {
            'title': '每日巡检任务',
            'dueAt': past_due,
            'recurrence': 'daily',
            'subtasks': [{'title': '看告警', 'done': True}],
        }).json()['plan']

        toggled = self.send(f"/api/plans/{created['id']}/toggle", {'done': True})
        self.assertEqual(toggled.status_code, 200)
        body = toggled.json()
        self.assertEqual(body['plan']['status'], 'done')
        self.assertIsNotNone(body['plan']['completedAt'])
        self.assertIsNotNone(body['nextPlan'])
        self.assertEqual(body['nextPlan']['status'], 'todo')
        self.assertEqual(body['nextPlan']['recurrence'], 'daily')
        # 即使原计划已逾期 3 天，新生成的下一期也必须是未来时间
        next_due = timezone.datetime.fromisoformat(body['nextPlan']['dueAt'])
        self.assertGreater(next_due, timezone.now())
        # 子步骤已自动重置为未完成
        self.assertEqual(body['nextPlan']['subtasks'][0]['done'], False)

        # 重开已完成计划不会重复生成新计划
        reopen = self.send(f"/api/plans/{created['id']}/toggle", {'done': False})
        self.assertEqual(reopen.status_code, 200)
        self.assertIsNone(reopen.json()['nextPlan'])
        self.assertEqual(Plan.objects.filter(owner=self.a).count(), 2)

    def test_snooze_overdue_and_workspace_revision(self):
        rev_before = self.client.get('/api/workspace/revision').json()['revision']
        overdue_due = (timezone.now() - timedelta(hours=5)).isoformat()
        future_due = (timezone.now() + timedelta(days=3)).isoformat()

        p_over = self.send('/api/plans', {'title': '过期计划', 'dueAt': overdue_due}).json()['plan']
        p_future = self.send('/api/plans', {'title': '未来计划', 'dueAt': future_due}).json()['plan']
        p_done = self.send('/api/plans', {'title': '已完成过期', 'dueAt': overdue_due, 'status': 'done'}).json()['plan']

        ws = self.client.get('/api/workspace').json()
        self.assertEqual(ws['activePlanCount'], 2)
        self.assertEqual(ws['overduePlanCount'], 1)
        rev_after = self.client.get('/api/workspace/revision').json()['revision']
        self.assertNotEqual(rev_before, rev_after)

        new_due = (timezone.now() + timedelta(hours=8)).isoformat()
        batch = self.send('/api/plans/snooze-overdue', {'dueAt': new_due})
        self.assertEqual(batch.status_code, 200)
        self.assertEqual(batch.json()['updatedCount'], 1)
        self.assertEqual(batch.json()['plans'][0]['id'], p_over['id'])

        # 未来计划与已完成计划的截止时间不应被改动
        self.assertEqual(Plan.objects.get(pk=p_future['id']).version, 1)
        self.assertEqual(Plan.objects.get(pk=p_done['id']).version, 1)

    def _upload_plan_file(self, name, raw_bytes, mime='application/octet-stream', plan_id=None, chunk_size=None):
        payload = {'name': name, 'size': len(raw_bytes), 'mime': mime}
        if plan_id:
            payload['planId'] = plan_id
        init = self.send('/api/plans/files/init', payload)
        self.assertEqual(init.status_code, 200, init.content)
        file_id = init.json()['file']['id']
        step = chunk_size or len(raw_bytes)
        offset = 0
        while offset < len(raw_bytes):
            part = raw_bytes[offset:offset + step]
            res = self.client.post(
                f'/api/plans/files/{file_id}/chunk?offset={offset}',
                data=part,
                content_type='application/octet-stream',
            )
            self.assertEqual(res.status_code, 200, res.content)
            offset += len(part)
        done = self.send(f'/api/plans/files/{file_id}/complete', {})
        self.assertEqual(done.status_code, 200, done.content)
        return done.json()['file']

    def test_plan_attachments_images_docs_limits_and_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            with override_settings(PLAN_ATTACHMENT_DIR=Path(tmp)):
                # 1. 超过 10MB 直接拒绝（413）
                too_big = self.send('/api/plans/files/init', {
                    'name': 'huge.pdf',
                    'size': 10 * 1024 * 1024 + 1,
                    'mime': 'application/pdf',
                })
                self.assertEqual(too_big.status_code, 413)
                self.assertEqual(too_big.json()['code'], 'file_too_large')

                # 2. 上传真实 PNG 图片（分片上传）+ PDF 文档 + SVG 文件（验证 SVG 不可内联）
                buf = io.BytesIO()
                Image.new('RGB', (48, 32), (11, 135, 112)).save(buf, format='PNG')
                png_bytes = buf.getvalue()
                img_file = self._upload_plan_file('架构截图.png', png_bytes, 'image/png', chunk_size=max(1, len(png_bytes) // 2))
                self.assertEqual(img_file['kind'], 'image')
                self.assertEqual(img_file['width'], 48)
                self.assertEqual(img_file['height'], 32)
                self.assertTrue(img_file['previewUrl'].endswith('?inline=1'))

                doc_bytes = b'%PDF-1.4\nplan spec document\n'
                doc_file = self._upload_plan_file('周报方案.pdf', doc_bytes, 'application/pdf')
                self.assertEqual(doc_file['kind'], 'document')
                self.assertEqual(doc_file['previewUrl'], '')

                svg_bytes = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
                svg_file = self._upload_plan_file('vector.svg', svg_bytes, 'image/svg+xml')
                self.assertNotEqual(svg_file['kind'], 'image')
                self.assertEqual(svg_file['previewUrl'], '')

                # 3. 绑定到新建计划
                created = self.send('/api/plans', {
                    'title': '带附件的执行计划',
                    'attachmentIds': [img_file['id'], doc_file['id'], svg_file['id']],
                })
                self.assertEqual(created.status_code, 200)
                plan = created.json()['plan']
                self.assertEqual(len(plan['attachments']), 3)

                # 4. 图片内联预览与文档/SVG 强制下载响应头检查
                inline_res = self.client.get(f"/api/plans/files/{img_file['id']}/content?inline=1")
                self.assertEqual(inline_res.status_code, 200)
                self.assertEqual(inline_res['Content-Type'], 'image/png')
                self.assertIn('inline;', inline_res['Content-Disposition'])
                self.assertEqual(b''.join(inline_res.streaming_content), png_bytes)

                svg_res = self.client.get(f"/api/plans/files/{svg_file['id']}/content?inline=1")
                self.assertEqual(svg_res.status_code, 200)
                self.assertEqual(svg_res['Content-Type'], 'application/octet-stream')
                self.assertIn('attachment;', svg_res['Content-Disposition'])
                self.assertEqual(b''.join(svg_res.streaming_content), svg_bytes)

                # 5. 多账号严格隔离：账号 B 无法访问、下载、删除或越权绑定账号 A 的附件
                self.client.force_login(self.b)
                self.assertEqual(self.client.get(f"/api/plans/files/{img_file['id']}/content").status_code, 404)
                self.assertEqual(self.send(f"/api/plans/files/{img_file['id']}", {}, method='delete').status_code, 404)
                hijack = self.send('/api/plans', {'title': '越权绑定', 'attachmentIds': [img_file['id']]})
                self.assertEqual(hijack.status_code, 400)

                # 6. 切回账号 A：移除一个附件时同步清理磁盘；删除计划时清理剩余磁盘文件
                self.client.force_login(self.a)
                svg_disk = attachment_path(PlanAttachment.objects.get(pk=svg_file['id']).storage_key)
                img_disk = attachment_path(PlanAttachment.objects.get(pk=img_file['id']).storage_key)
                self.assertTrue(svg_disk.is_file())
                self.assertTrue(img_disk.is_file())

                patched = self.send(f"/api/plans/{plan['id']}", {
                    'attachmentIds': [img_file['id'], doc_file['id']],
                }, method='patch')
                self.assertEqual(patched.status_code, 200)
                self.assertEqual(len(patched.json()['plan']['attachments']), 2)
                self.assertFalse(svg_disk.exists())

                deleted = self.send(f"/api/plans/{plan['id']}", {}, method='delete')
                self.assertEqual(deleted.status_code, 200)
                self.assertFalse(img_disk.exists())
                self.assertEqual(PlanAttachment.objects.filter(owner=self.a).count(), 0)
