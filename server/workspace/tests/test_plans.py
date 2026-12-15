from datetime import timedelta
from django.utils import timezone
from workspace.models import Plan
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
