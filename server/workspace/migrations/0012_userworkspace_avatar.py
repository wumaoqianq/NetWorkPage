from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ('workspace', '0011_mailfileattachment'),
    ]

    operations = [
        migrations.AddField(
            model_name='userworkspace',
            name='avatar_path',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
        migrations.AddField(
            model_name='userworkspace',
            name='avatar_updated_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
