from django.urls import path
from enhancements import shares, metadata, reminders

urlpatterns = [
    path('shares', shares.shares),
    path('shares/<str:pk>', shares.revoke),
    path('public/shares/<str:token>', shares.public_share),
    path('public/shares/<str:token>/sites/<int:index>/icon', shares.public_share_icon),
    path('public/shares/<str:token>/sites/<int:index>/preview', shares.public_share_preview),
    path('sites/<str:pk>/metadata', metadata.metadata),
    path('sites/<str:pk>/archives', metadata.archives),
    path('sites/<str:pk>/monitor', metadata.monitor),
    path('reminders', reminders.reminders),
    path('reminders/<str:pk>', reminders.delete_reminder),
    path('notifications', reminders.notifications),
    path('notifications/<str:pk>', reminders.read_notification),
]
