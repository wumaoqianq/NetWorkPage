import uuid
from django.db import migrations, models


def populate_public_ids(apps, schema_editor):
    User = apps.get_model('auth', 'User')
    UserWorkspace = apps.get_model('workspace', 'UserWorkspace')
    for ws in UserWorkspace.objects.filter(public_id__isnull=True):
        ws.public_id = uuid.uuid4()
        ws.save(update_fields=['public_id'])
    existing_owners = set(UserWorkspace.objects.values_list('owner_id', flat=True))
    for user in User.objects.all():
        if user.pk not in existing_owners:
            UserWorkspace.objects.create(owner_id=user.pk, public_id=uuid.uuid4())


class Migration(migrations.Migration):

    dependencies = [
        ('workspace', '0007_social_mail_notifications_visits'),
    ]

    operations = [
        migrations.AddField(
            model_name='userworkspace',
            name='public_id',
            field=models.UUIDField(editable=False, null=True),
        ),
        migrations.RunPython(populate_public_ids, migrations.RunPython.noop),
        migrations.AlterField(
            model_name='userworkspace',
            name='public_id',
            field=models.UUIDField(default=uuid.uuid4, editable=False, unique=True),
        ),
    ]
