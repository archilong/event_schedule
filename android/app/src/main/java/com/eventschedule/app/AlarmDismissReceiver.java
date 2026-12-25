package com.eventschedule.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.NotificationManagerCompat;

public class AlarmDismissReceiver extends BroadcastReceiver {
    public static final String ACTION_DISMISS_ALARM = "com.eventschedule.app.ALARM_DISMISS";
    public static final String ACTION_STOP_ALARM_EFFECTS = "com.eventschedule.app.STOP_ALARM_EFFECTS";
    public static final String ACTION_TEST_ALARM = "com.eventschedule.app.TEST_BAND_ALARM";
    public static final String EXTRA_SNOOZE_MINUTES = "snoozeMinutes";
    public static final String EXTRA_STOP_ALL = "stopAll";
    public static final String EXTRA_FROM_PULSE = "fromPulse";
    public static final int TEST_ALARM_ID = 918273;
    private static final Handler TEST_ALARM_HANDLER = new Handler(Looper.getMainLooper());
    private static Runnable pendingTestTimeout;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_TEST_ALARM.equals(action)) {
            triggerTestAlarm(context);
            return;
        }
        if (!ACTION_DISMISS_ALARM.equals(action)) return;

        int alarmId = intent.getIntExtra(SystemAlarmReceiver.EXTRA_ID, 0);
        int snoozeMinutes = intent.getIntExtra(EXTRA_SNOOZE_MINUTES, 0);
        boolean stopAll = intent.getBooleanExtra(EXTRA_STOP_ALL, false);
        if (stopAll || alarmId == TEST_ALARM_ID) {
            cancelPendingTestTimeout();
        }

        int activePulseId = BandPulseController.getActiveOriginalId(context);
        int activeAlarmId = AlarmEffects.getActiveAlarmId();
        boolean matchesActivePulse = stopAll || alarmId == 0 || (activePulseId != 0 && alarmId == activePulseId);
        boolean matchesActiveAlarm = stopAll || alarmId == 0 || (activeAlarmId != 0 && alarmId == activeAlarmId);

        if (matchesActivePulse) {
            BandPulseController.stop(context, true);
        }

        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (alarmId != 0) {
            manager.cancel(alarmId);
            // Also cancel potential snooze copies for this id.
            manager.cancel(snoozeIdFor(alarmId));
            AlarmEffects.untrackNotification(alarmId);
        }
        if (stopAll) {
            AlarmEffects.cancelTrackedNotifications(context);
        }

        if (matchesActiveAlarm) {
            AlarmEffects.stopAll();
        }

        // Stop the ringing MediaPlayer and Vibrator inside any open alarm activity, plus WebView alarms.
        Intent stopBroadcast = new Intent(ACTION_STOP_ALARM_EFFECTS)
            .setPackage(context.getPackageName())
            .putExtra(SystemAlarmReceiver.EXTRA_ID, alarmId)
            .putExtra(EXTRA_STOP_ALL, stopAll || alarmId == TEST_ALARM_ID);
        context.sendBroadcast(stopBroadcast);

        if (snoozeMinutes > 0 && alarmId != 0) {
            scheduleSnooze(context, intent, alarmId, snoozeMinutes);
        }
    }

    public static int snoozeIdFor(int originalId) {
        if (originalId >= 1_100_000 && originalId < 1_900_000) {
            return originalId;
        }
        return 1_100_000 + Math.floorMod(originalId, 800_000);
    }

    private static synchronized void cancelPendingTestTimeout() {
        if (pendingTestTimeout != null) {
            TEST_ALARM_HANDLER.removeCallbacks(pendingTestTimeout);
            pendingTestTimeout = null;
        }
    }

    private static void scheduleSnooze(Context context, Intent source, int originalId, int snoozeMinutes) {
        Intent snooze = new Intent(context, SystemAlarmReceiver.class)
            .setAction(SystemAlarmReceiver.ACTION_SYSTEM_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, snoozeIdFor(originalId))
            .putExtra(SystemAlarmReceiver.EXTRA_TITLE, source.getStringExtra(SystemAlarmReceiver.EXTRA_TITLE) != null
                ? source.getStringExtra(SystemAlarmReceiver.EXTRA_TITLE)
                : "稍后提醒")
            .putExtra(SystemAlarmReceiver.EXTRA_BODY, source.getStringExtra(SystemAlarmReceiver.EXTRA_BODY) != null
                ? source.getStringExtra(SystemAlarmReceiver.EXTRA_BODY)
                : "已推迟 5 分钟再次提醒")
            .putExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES, source.getStringExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES))
            .putExtra(SystemAlarmReceiver.EXTRA_SOUND, source.getBooleanExtra(SystemAlarmReceiver.EXTRA_SOUND, true))
            .putExtra(SystemAlarmReceiver.EXTRA_VIBRATION, source.getBooleanExtra(SystemAlarmReceiver.EXTRA_VIBRATION, true))
            .putExtra(SystemAlarmReceiver.EXTRA_REPEATS_DAILY, false);
        long triggerAt = System.currentTimeMillis() + snoozeMinutes * 60_000L;
        SystemAlarmReceiver.schedule(context, snooze, triggerAt);
    }

    public static void triggerTestAlarm(Context context) {
        Context appContext = context.getApplicationContext();
        Intent alarm = new Intent(appContext, SystemAlarmReceiver.class)
            .setAction(SystemAlarmReceiver.ACTION_SYSTEM_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, TEST_ALARM_ID)
            .putExtra(SystemAlarmReceiver.EXTRA_TITLE, "手环/手表联动测试")
            .putExtra(SystemAlarmReceiver.EXTRA_BODY, "手环收到提醒后，点「关闭提醒」或清除这条通知，手机会同步停止响铃和震动。")
            .putExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES, "[\"手表/手环联动测试事件\"]")
            .putExtra(SystemAlarmReceiver.EXTRA_SOUND, true)
            .putExtra(SystemAlarmReceiver.EXTRA_VIBRATION, true)
            .putExtra(SystemAlarmReceiver.EXTRA_REPEATS_DAILY, false);
        alarm.addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        appContext.sendBroadcast(alarm);

        // Safety net: stop test alarm automatically after 90 seconds if unattended.
        synchronized (AlarmDismissReceiver.class) {
            cancelPendingTestTimeout();
            pendingTestTimeout = () -> {
                synchronized (AlarmDismissReceiver.class) {
                    pendingTestTimeout = null;
                }
                Intent stop = new Intent(appContext, AlarmDismissReceiver.class)
                    .setAction(ACTION_DISMISS_ALARM)
                    .putExtra(SystemAlarmReceiver.EXTRA_ID, TEST_ALARM_ID)
                    .putExtra(EXTRA_STOP_ALL, false);
                appContext.sendBroadcast(stop);
            };
            TEST_ALARM_HANDLER.postDelayed(pendingTestTimeout, 90_000L);
        }
    }
}
