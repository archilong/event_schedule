package com.eventschedule.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.service.notification.NotificationListenerService;
import android.service.notification.NotificationListenerService.RankingMap;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;

import androidx.core.app.NotificationManagerCompat;

public class AlarmNotificationListenerService extends NotificationListenerService {
    private static final long MIN_AGE_FOR_EXTERNAL_REMOVAL_MS = 1800L;

    public static boolean isAccessGranted(Context context) {
        String enabled = android.provider.Settings.Secure.getString(
            context.getContentResolver(),
            "enabled_notification_listeners"
        );
        if (TextUtils.isEmpty(enabled)) return false;
        String flat = context.getPackageName() + "/";
        for (String entry : enabled.split(":")) {
            if (entry != null && (entry.startsWith(flat) || entry.equals(context.getPackageName()))) {
                return true;
            }
        }
        return false;
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        onNotificationRemoved(sbn, null, 0);
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn, RankingMap rankingMap) {
        onNotificationRemoved(sbn, rankingMap, 0);
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn, RankingMap rankingMap, int reason) {
        if (sbn == null || sbn.getPackageName() == null || !getPackageName().equals(sbn.getPackageName())) {
            return;
        }
        if (reason == REASON_APP_CANCEL || reason == REASON_APP_CANCEL_ALL || reason == REASON_CHANNEL_BANNED || reason == REASON_TIMEOUT) {
            return;
        }
        Notification notification = sbn.getNotification();
        if (notification == null || !isStrongAlarmNotification(notification)) {
            return;
        }
        if (System.currentTimeMillis() - sbn.getPostTime() < MIN_AGE_FOR_EXTERNAL_REMOVAL_MS) {
            return;
        }

        if (Notification.CATEGORY_ALARM.equals(notification.category)) {
            NotificationManagerCompat.from(this).cancel(sbn.getId());
        }
        AlarmEffects.stopAll();

        Intent dismiss = new Intent(this, AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, sbn.getId())
            .putExtra(AlarmDismissReceiver.EXTRA_STOP_ALL, true);
        sendBroadcast(dismiss);

        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                cancelNotification(sbn.getKey());
            }
        } catch (Exception ignored) {
            // Notification was already removed.
        }
    }

    private boolean isStrongAlarmNotification(Notification notification) {
        if (Notification.CATEGORY_ALARM.equals(notification.category)) return true;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O && notification.getChannelId() != null) {
            String channelId = notification.getChannelId();
            return channelId.startsWith("event_butler_system_alarm_") || channelId.startsWith(BandPulseController.CHANNEL_ID);
        }
        return false;
    }
}
