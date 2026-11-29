from django.core.management.base import BaseCommand

from workspace.update_requests import process


class Command(BaseCommand):
    help = '处理固定 Debian 更新服务接收的一个网站更新请求'

    def handle(self, *args, **options):
        process()
