from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('workspace', '0009_invite_management_fields'),
    ]

    operations = [
        migrations.AddField(
            model_name='userworkspace',
            name='theme',
            field=models.CharField(default='light', max_length=24),
        ),
    ]
