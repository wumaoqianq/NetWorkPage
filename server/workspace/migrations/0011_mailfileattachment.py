from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion
import uuid


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('workspace', '0010_userworkspace_theme'),
    ]

    operations = [
        migrations.CreateModel(
            name='MailFileAttachment',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('original_name', models.CharField(max_length=255)),
                ('mime', models.CharField(default='application/octet-stream', max_length=120)),
                ('size', models.BigIntegerField()),
                ('uploaded_bytes', models.BigIntegerField(default=0)),
                ('storage_key', models.CharField(max_length=120, unique=True)),
                ('status', models.CharField(default='uploading', max_length=20)),
                ('expires_at', models.DateTimeField()),
                ('cleaned_at', models.DateTimeField(blank=True, null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('mail', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name='file_attachments', to='workspace.mailmessage')),
                ('uploader', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='uploaded_mail_files', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'indexes': [
                    models.Index(fields=['mail', 'created_at'], name='workspace_m_mail_id_9a3f21_idx'),
                    models.Index(fields=['status', 'expires_at'], name='workspace_m_status_4b6e12_idx'),
                    models.Index(fields=['uploader', 'mail', 'status'], name='workspace_m_uploade_8c2d54_idx'),
                ],
            },
        ),
    ]
