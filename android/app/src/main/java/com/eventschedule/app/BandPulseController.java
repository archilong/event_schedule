package com.eventschedule.app;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

public class BandPulseController extends BroadcastReceiver {
    public static final String ACTION_PULSE_TICK = "com.eventschedule.app.BAND_PULSE_TICK";
    public static final String CHANNEL_ID = "event_butler_band_pulse_silent_v1";
    private static final String PREFS = "event_schedule_band_pulse";
    private static final String KEY_ACTIVE = "active";
    private static final String KEY_ORIGINAL_ID = "original_id";
    private static final String KEY_SEQUENCE = "sequence";
    private static final String KEY_END_AT = "end_at";
    private static final String KEY_TITLE = "title";
    private static final String KEY_BODY = "body";
    private static final long PULSE_INTERVAL_MS = 3000L;
    private static final long MAX_DURATION_MS = 120_000L;
    private static final int MAX_ACTIVE_PULSE_NOTIFICATIONS = 40;

    public static synchronized void start(Context context, int originalId, String title, String body) {
        cancelActive(context, false);
        Context app = context.getApplicationContext();
        createChannel(app);
        long now = System.currentTimeMillis();
        prefs(app).edit()
            .putBoolean(KEY_ACTIVE, true)
            .putInt(KEY_ORIGINAL_ID, originalId)
            .putInt(KEY_SEQUENCE, 1)
            .putLong(KEY_END_AT, now + MAX_DURATION_MS)
            .putString(KEY_TITLE, title == null ? "事件管家提醒" : title)
            .putString(KEY_BODY, body == null ? "" : body)
            .apply();
        postPulse(app, originalId, title, body, 1);
        scheduleNext(app, System.currentTimeMillis() + PULSE_INTERVAL_MS);
    }

    public static synchronized int getActiveOriginalId(Context context) {
        SharedPreferences sp = prefs(context);
        if (!sp.getBoolean(KEY_ACTIVE, false)) return 0;
        return sp.getInt(KEY_ORIGINAL_ID, 0);
    }

    public static boolean isPulseNotificationId(int notificationId) {
        return notificationId >= 3_000_000 && notificationId < 13_000_000;
    }

    public static synchronized void stop(Context context, boolean cancelNotifications) {
        cancelActive(context, cancelNotifications);
    }

    private static void cancelActive(Context context, boolean cancelNotifications) {
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        boolean wasActive = sp.getBoolean(KEY_ACTIVE, false);
        int firstId = pulseNotificationId(sp.getInt(KEY_ORIGINAL_ID, 0), 1);
        int count = sp.getInt(KEY_SEQUENCE, 0) + 2;
        sp.edit().putBoolean(KEY_ACTIVE, false).putInt(KEY_SEQUENCE, 0).apply();

        Intent stopIntent = new Intent(app, BandPulseController.class).setAction(ACTION_PULSE_TICK);
        PendingIntent existing = PendingIntent.getBroadcast(
            app, 0, stopIntent, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (existing != null) {
            AlarmManager am = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
            am.cancel(existing);
            existing.cancel();
        }

        if (cancelNotifications || wasActive) {
            NotificationManagerCompat manager = NotificationManagerCompat.from(app);
            int originalId = sp.getInt(KEY_ORIGINAL_ID, 0);
            for (int i = 1; i <= count && i <= MAX_ACTIVE_PULSE_NOTIFICATIONS + 5; i++) {
                manager.cancel(pulseNotificationId(originalId, i));
            }
            if (cancelNotifications) {
                for (int seq = Math.max(1, count - 50); seq <= count + 20; seq++) {
                    manager.cancel(pulseNotificationId(originalId, seq));
                }
            }
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!ACTION_PULSE_TICK.equals(intent.getAction())) return;
        handleTick(context.getApplicationContext());
    }

    private static synchronized void handleTick(Context app) {
        SharedPreferences sp = prefs(app);
        if (!sp.getBoolean(KEY_ACTIVE, false)) return;
        long now = System.currentTimeMillis();
        if (now >= sp.getLong(KEY_END_AT, 0)) {
            cancelActive(app, true);
            return;
        }
        int originalId = sp.getInt(KEY_ORIGINAL_ID, 0);
        int previousSeq = sp.getInt(KEY_SEQUENCE, 1);
        int seq = previousSeq + 1;
        sp.edit().putInt(KEY_SEQUENCE, seq).apply();
        NotificationManagerCompat.from(app).cancel(pulseNotificationId(originalId, previousSeq));
        postPulse(
            app,
            originalId,
            sp.getString(KEY_TITLE, "事件管家提醒"),
            sp.getString(KEY_BODY, ""),
            seq
        );
        scheduleNext(app, now + PULSE_INTERVAL_MS);
    }

    private static void postPulse(Context context, int originalId, String title, String body, int sequence) {
        createChannel(context);
        Intent dismiss = new Intent(context, AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .setData(Uri.parse("eventschedule://alarm/pulse/" + originalId + "/" + sequence))
            .putExtra(SystemAlarmReceiver.EXTRA_ID, originalId)
            .putExtra(AlarmDismissReceiver.EXTRA_STOP_ALL, true)
            .putExtra(AlarmDismissReceiver.EXTRA_FROM_PULSE, true);
        int piRequestCode = 4_000_000 + Math.floorMod(originalId, 100_000) * 10 + (sequence % 10);
        PendingIntent dismissPi = PendingIntent.getBroadcast(
            context, piRequestCode, dismiss, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent contentIntent = new Intent(context, MainActivity.class)
            .setAction(MainActivity.ACTION_OPEN_EVENTS)
            .setData(Uri.parse("eventschedule://alarm/pulse-open/" + originalId))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            context, 5_000_000 + Math.floorMod(originalId, 100_000), contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String pulseTitle = sequence <= 1 ? title : title + " · 震动提醒 " + sequence;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(pulseTitle)
            .setContentText(body == null || body.isEmpty() ? "清除此通知即可关闭手机提醒" : body)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setOngoing(false)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setSound(null)
            .setVibrate(new long[] { 0 })
            .setDeleteIntent(dismissPi)
            .setContentIntent(contentPi);
        try {
            NotificationManagerCompat.from(context).notify(pulseNotificationId(originalId, sequence), builder.build());
        } catch (SecurityException ignored) {
            // Notification permission is optional for keeping the phone ringing silently on the band.
        }
    }

    private static int pulseNotificationId(int originalId, int sequence) {
        return 3_000_000 + Math.floorMod(originalId, 100_000) * 100 + (sequence % 97);
    }

    private static void scheduleNext(Context context, long triggerAtMs) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(context, BandPulseController.class).setAction(ACTION_PULSE_TICK);
        PendingIntent pi = PendingIntent.getBroadcast(
            context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        try {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        } catch (SecurityException denied) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        }
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "手环连续震动提醒", NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("向小米运动健康同步震动脉冲，手机本身静音不振动");
        channel.enableVibration(false);
        channel.setVibrationPattern(new long[] { 0 });
        channel.setSound(null, null);
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
