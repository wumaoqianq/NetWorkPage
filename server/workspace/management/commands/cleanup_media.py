from django.core.management.base import BaseCommand
from workspace.media import collect_garbage
from workspace.mail_files import cleanup_expired_mail_files


class Command(BaseCommand):
    help = 'Mark unreferenced preview files, delete expired orphans, and purge expired 24h mail file caches'

    def handle(self, *args, **options):
        deleted = collect_garbage()
        mail_gc = cleanup_expired_mail_files()
        self.stdout.write(
            f'Media cleanup completed; {len(deleted)} expired orphan files deleted; '
            f'{mail_gc["cleanedFiles"]} expired mail cache files purged'
        )
