package com.eventschedule.app;

import android.app.AlarmManager;
import android.app.ActivityOptions;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;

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
    public static final String CHANNEL_ID = "event_butler_system_alarm_loud_v5";
    private static final String SOUND_ONLY_CHANNEL_ID = "event_butler_system_alarm_sound_v5";
    private static final String VIBRATE_ONLY_CHANNEL_ID = "event_butler_system_alarm_vibrate_v5";
    private static final String SILENT_CHANNEL_ID = "event_butler_system_alarm_silent_v5";
    static final String EXTRA_AT = "at";
    private static final long DAY_MS = 24L * 60L * 60L * 1000L;
    private static final long[] VIBRATION_PATTERN = new long[] { 0, 700, 250, 700, 250, 1000 };

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!ACTION_SYSTEM_ALARM.equals(intent.getAction())) return;
        createChannel(context);

        int id = intent.getIntExtra(EXTRA_ID, 0);
        boolean sound = intent.getBooleanExtra(EXTRA_SOUND, true);
        boolean vibration = intent.getBooleanExtra(EXTRA_VIBRATION, true);
        String channelId = channelIdFor(sound, vibration);
        Intent alarmActivityIntent = new Intent(context, SystemAlarmActivity.class)
            .setAction(ACTION_SYSTEM_ALARM)
            .setData(Uri.parse("eventschedule://alarm/open/" + id))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtras(intent);
        PendingIntent fullScreenIntent = PendingIntent.getActivity(
            context,
            id,
            alarmActivityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Bundle fullScreenOptions = buildBackgroundStartOptions();

        Intent dismissIntent = new Intent(context, AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .setData(Uri.parse("eventschedule://alarm/dismiss/" + id))
            .putExtras(intent)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, id);
        PendingIntent dismissPendingIntent = PendingIntent.getBroadcast(
            context,
            1_000_000 + Math.floorMod(id, 900_000),
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Intent snoozeIntent = new Intent(context, AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .setData(Uri.parse("eventschedule://alarm/snooze/" + id))
            .putExtras(intent)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, id)
            .putExtra(AlarmDismissReceiver.EXTRA_SNOOZE_MINUTES, 5);
        PendingIntent snoozePendingIntent = PendingIntent.getBroadcast(
            context,
            2_000_000 + Math.floorMod(id, 900_000),
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        // For wearables (e.g. Mi Smart Band 9 via Mi Fitness) also include a standard close action whose action
        // intent is a plain activity/service-free broadcast. Ongoing=false + deleteIntent ensures swiping on the band
        // or clearing the notification stops the phone's sound, vibration and pop-up.
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(intent.getStringExtra(EXTRA_TITLE))
            .setContentText(intent.getStringExtra(EXTRA_BODY))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(intent.getStringExtra(EXTRA_BODY)))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(false)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setDeleteIntent(dismissPendingIntent)
            .setContentIntent(fullScreenIntent)
            .setFullScreenIntent(fullScreenIntent, true)
            .addAction(new NotificationCompat.Action.Builder(
                android.R.drawable.ic_menu_close_clear_cancel,
                "关闭提醒",
                dismissPendingIntent
            ).setShowsUserInterface(false).build())
            .addAction(new NotificationCompat.Action.Builder(
                android.R.drawable.ic_popup_reminder,
                "稍后5分钟",
                snoozePendingIntent
            ).setShowsUserInterface(false).build());

        if (vibration) {
            builder.setVibrate(VIBRATION_PATTERN);
        } else {
            builder.setVibrate(new long[] { 0 });
        }
        if (sound) {
            builder.setSound(Settings.System.DEFAULT_ALARM_ALERT_URI);
        } else if (!vibration) {
            builder.setSilent(true);
        }

        try {
            NotificationManagerCompat.from(context).notify(id, builder.build());
            AlarmEffects.trackNotification(id);
            AlarmEffects.setActiveAlarmId(id);
        } catch (SecurityException ignored) {
            // Android 13+ can deny notification permission; AlarmClock still wakes and keeps a status-bar alarm.
        }

        if (vibration) {
            BandPulseController.start(
                context,
                id,
                intent.getStringExtra(EXTRA_TITLE),
                intent.getStringExtra(EXTRA_BODY)
            );
        }

        try {
            if (fullScreenOptions != null) {
                fullScreenIntent.send(context, 0, null, null, null, null, fullScreenOptions);
            } else {
                fullScreenIntent.send();
            }
        } catch (PendingIntent.CanceledException ignored) {
            // Tapping the visible alarm notification can still open the alarm screen.
        }

        if (intent.getBooleanExtra(EXTRA_REPEATS_DAILY, false)) {
            Intent nextIntent = new Intent(intent);
            long now = System.currentTimeMillis();
            long baseAt = intent.getLongExtra(EXTRA_AT, now);
            long nextAt;
            if (baseAt > 0L) {
                long days = baseAt <= now ? ((now - baseAt) / DAY_MS) + 1L : 0L;
                nextAt = baseAt + days * DAY_MS;
            } else {
                nextAt = now + DAY_MS;
            }
            nextIntent.putExtra(EXTRA_AT, nextAt);
            schedule(context, nextIntent, nextAt);
            EventScheduleNativePlugin.updateSavedSystemAlarm(context, nextIntent, nextAt);
        }
    }

    public static void schedule(Context context, Intent intent, long atMillis) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        int id = intent.getIntExtra(EXTRA_ID, 0);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Intent showIntent = new Intent(context, MainActivity.class);
        PendingIntent showPendingIntent = PendingIntent.getActivity(
            context,
            3_000_000 + Math.floorMod(id, 900_000),
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, pendingIntent);
            return;
        }
        try {
            AlarmManager.AlarmClockInfo alarmClockInfo = new AlarmManager.AlarmClockInfo(atMillis, showPendingIntent);
            alarmManager.setAlarmClock(alarmClockInfo, pendingIntent);
        } catch (SecurityException denied) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, pendingIntent);
        }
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
            if (alarmManager != null) alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }
        NotificationManagerCompat.from(context).cancel(id);
        AlarmEffects.untrackNotification(id);
        if (id != 0 && AlarmEffects.getActiveAlarmId() == id) {
            AlarmEffects.stopAll();
        }
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel loudChannel = new NotificationChannel(
            CHANNEL_ID,
            "事件管家系统闹钟",
            NotificationManager.IMPORTANCE_HIGH
        );
        loudChannel.setDescription("用于事件管家的系统级闹钟提醒");
        loudChannel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        loudChannel.enableVibration(true);
        loudChannel.setVibrationPattern(VIBRATION_PATTERN);
        loudChannel.setSound(Settings.System.DEFAULT_ALARM_ALERT_URI, new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        loudChannel.setLightColor(Color.RED);

        NotificationChannel soundOnlyChannel = new NotificationChannel(
            SOUND_ONLY_CHANNEL_ID,
            "事件管家系统闹钟（仅声音）",
            NotificationManager.IMPORTANCE_HIGH
        );
        soundOnlyChannel.setDescription("用于只播放声音的事件管家强提醒");
        soundOnlyChannel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        soundOnlyChannel.enableVibration(false);
        soundOnlyChannel.setSound(Settings.System.DEFAULT_ALARM_ALERT_URI, new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        soundOnlyChannel.setLightColor(Color.RED);

        NotificationChannel vibrateOnlyChannel = new NotificationChannel(
            VIBRATE_ONLY_CHANNEL_ID,
            "事件管家系统闹钟（仅震动）",
            NotificationManager.IMPORTANCE_HIGH
        );
        vibrateOnlyChannel.setDescription("用于只震动的事件管家强提醒");
        vibrateOnlyChannel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        vibrateOnlyChannel.enableVibration(true);
        vibrateOnlyChannel.setVibrationPattern(VIBRATION_PATTERN);
        vibrateOnlyChannel.setSound(null, null);
        vibrateOnlyChannel.setLightColor(Color.RED);

        NotificationChannel silentChannel = new NotificationChannel(
            SILENT_CHANNEL_ID,
            "事件管家系统闹钟（静音）",
            NotificationManager.IMPORTANCE_HIGH
        );
        silentChannel.setDescription("用于不播放声音和震动的事件管家强提醒");
        silentChannel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        silentChannel.enableVibration(false);
        silentChannel.setSound(null, null);
        silentChannel.setLightColor(Color.RED);

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(loudChannel);
        manager.createNotificationChannel(soundOnlyChannel);
        manager.createNotificationChannel(vibrateOnlyChannel);
        manager.createNotificationChannel(silentChannel);
    }

    private static String channelIdFor(boolean sound, boolean vibration) {
        if (sound && vibration) return CHANNEL_ID;
        if (sound) return SOUND_ONLY_CHANNEL_ID;
        if (vibration) return VIBRATE_ONLY_CHANNEL_ID;
        return SILENT_CHANNEL_ID;
    }

    private static Bundle buildBackgroundStartOptions() {
        if (Build.VERSION.SDK_INT < 34) return null;
        ActivityOptions options = ActivityOptions.makeBasic();
        options.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
        return options.toBundle();
    }
}
