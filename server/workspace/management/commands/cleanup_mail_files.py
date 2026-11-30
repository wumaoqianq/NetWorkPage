import json
from django.core.management.base import BaseCommand
from workspace.mail_files import cleanup_expired_mail_files


class Command(BaseCommand):
    help = '清理超过 24 小时缓存期的通信箱文件附件与废弃草稿'

    def handle(self, *args, **options):
        result = cleanup_expired_mail_files()
        self.stdout.write(json.dumps(result, ensure_ascii=False))
