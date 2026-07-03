package com.eventschedule.app;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

public class SystemAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_SYSTEM_ALARM = "com.eventschedule.app.SYSTEM_ALARM";
    public static final String EXTRA_ID = "id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_EVENT_TITLES = "eventTitles";
    public static final String EXTRA_SOUND = "sound";
    public static final String EXTRA_VIBRATION = "vibration";
    public static final String EXTRA_REPEATS_DAILY = "repeatsDaily";
    public static final String CHANNEL_ID = "event_schedule_system_alarm";
    static final String EXTRA_AT = "at";
    private static final long DAY_MS = 24L * 60L * 60L * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            EventScheduleNativePlugin.restoreSavedSystemAlarms(context);
            return;
        }
        if (!ACTION_SYSTEM_ALARM.equals(intent.getAction())) return;
        createChannel(context);

        int id = intent.getIntExtra(EXTRA_ID, 0);
        Intent alarmActivityIntent = new Intent(context, SystemAlarmActivity.class)
            .setAction(ACTION_SYSTEM_ALARM)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtras(intent);
        PendingIntent fullScreenIntent = PendingIntent.getActivity(
            context,
            id,
            alarmActivityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(intent.getStringExtra(EXTRA_TITLE))
            .setContentText(intent.getStringExtra(EXTRA_BODY))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(intent.getStringExtra(EXTRA_BODY)))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreenIntent)
            .setFullScreenIntent(fullScreenIntent, true);

        if (intent.getBooleanExtra(EXTRA_VIBRATION, true)) {
            builder.setVibrate(new long[] { 0, 700, 250, 700, 250, 1000 });
        }

        try {
            NotificationManagerCompat.from(context).notify(id, builder.build());
        } catch (SecurityException ignored) {
            // Android 13+ can deny notification permission; the full-screen Activity is still launched below.
        }
        context.startActivity(alarmActivityIntent);

        if (intent.getBooleanExtra(EXTRA_REPEATS_DAILY, false)) {
            Intent nextIntent = new Intent(intent);
            long nextAt = System.currentTimeMillis() + DAY_MS;
            while (nextAt <= System.currentTimeMillis()) {
                nextAt += DAY_MS;
            }
            nextIntent.putExtra(EXTRA_AT, nextAt);
            schedule(context, nextIntent, nextAt);
            EventScheduleNativePlugin.updateSavedSystemAlarm(context, nextIntent, nextAt);
        }
    }

    public static void schedule(Context context, Intent intent, long atMillis) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            intent.getIntExtra(EXTRA_ID, 0),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Intent showIntent = new Intent(context, MainActivity.class);
        PendingIntent showPendingIntent = PendingIntent.getActivity(
            context,
            intent.getIntExtra(EXTRA_ID, 0) + 500000,
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        AlarmManager.AlarmClockInfo alarmClockInfo = new AlarmManager.AlarmClockInfo(atMillis, showPendingIntent);
        alarmManager.setAlarmClock(alarmClockInfo, pendingIntent);
    }

    public static void cancel(Context context, int id) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(context, SystemAlarmReceiver.class)
            .setAction(ACTION_SYSTEM_ALARM)
            .putExtra(EXTRA_ID, id);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            id,
            intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pendingIntent != null) {
            alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }
        NotificationManagerCompat.from(context).cancel(id);
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "事件计划系统闹钟",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("用于事件计划的系统级闹钟提醒");
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        channel.enableVibration(true);
        channel.setLightColor(Color.RED);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(channel);
    }
}
