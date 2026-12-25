package com.eventschedule.app;

import android.content.Context;
import androidx.core.app.NotificationManagerCompat;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

public final class AlarmEffects {
    public static final long MAX_ALARM_DURATION_MS = 60_000L;
    private static final Handler AUTO_STOP_HANDLER = new Handler(Looper.getMainLooper());
    private static MediaPlayer alarmPlayer;
    private static Vibrator alarmVibrator;
    private static int activeAlarmId;
    private static int soundGeneration;
    private static int vibrationGeneration;
    private static Runnable soundAutoStopRunnable;
    private static Runnable vibrationAutoStopRunnable;
    private static final Set<Integer> activeNotificationIds = Collections.synchronizedSet(new HashSet<>());
    private static final long[] VIBRATION_PATTERN = new long[] { 0, 700, 250, 700, 250, 1000 };

    private AlarmEffects() {}

    public static synchronized void setActiveAlarmId(int id) {
        if (id != 0) activeAlarmId = id;
    }

    public static synchronized int getActiveAlarmId() {
        return activeAlarmId;
    }

    public static synchronized void clearActiveAlarmId(int id) {
        if (id == 0 || activeAlarmId == id) activeAlarmId = 0;
    }

    public static synchronized int getVibrationGeneration() {
        return vibrationGeneration;
    }

    public static synchronized void startSound(Context context) {
        stopSound();
        soundGeneration += 1;
        final int generation = soundGeneration;
        try {
            Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmUri == null) {
                alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            MediaPlayer player = new MediaPlayer();
            alarmPlayer = player;
            player.setDataSource(context.getApplicationContext(), alarmUri);
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            player.setLooping(true);
            player.setOnPreparedListener((mp) -> {
                synchronized (AlarmEffects.class) {
                    if (alarmPlayer == mp) {
                        try {
                            mp.start();
                        } catch (IllegalStateException ignored) {
                            stopSound();
                        }
                    } else {
                        try {
                            mp.release();
                        } catch (Exception ignored) {
                            // Already released.
                        }
                    }
                }
            });
            player.setOnErrorListener((mp, what, extra) -> {
                synchronized (AlarmEffects.class) {
                    if (alarmPlayer == mp) stopSound();
                }
                return true;
            });
            player.prepareAsync();
            soundAutoStopRunnable = () -> stopSoundIfGeneration(generation);
            AUTO_STOP_HANDLER.postDelayed(soundAutoStopRunnable, MAX_ALARM_DURATION_MS);
        } catch (Exception ignored) {
            stopSound();
        }
    }

    public static synchronized void stopSoundIfGeneration(int generation) {
        if (soundGeneration == generation) {
            stopSound();
        }
    }

    public static synchronized void stopSound() {
        if (soundAutoStopRunnable != null) {
            AUTO_STOP_HANDLER.removeCallbacks(soundAutoStopRunnable);
            soundAutoStopRunnable = null;
        }
        if (alarmPlayer == null) return;
        try {
            if (alarmPlayer.isPlaying()) {
                alarmPlayer.stop();
            }
        } catch (IllegalStateException ignored) {
            // Already stopped.
        }
        alarmPlayer.release();
        alarmPlayer = null;
    }

    public static synchronized int startVibration(Context context) {
        stopVibration();
        vibrationGeneration += 1;
        final int generation = vibrationGeneration;
        Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) context.getApplicationContext()
                .getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) context.getApplicationContext().getSystemService(Context.VIBRATOR_SERVICE);
        }
        alarmVibrator = vibrator;
        if (vibrator == null || !vibrator.hasVibrator()) return generation;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            VibrationAttributes attributes = new VibrationAttributes.Builder()
                .setUsage(VibrationAttributes.USAGE_ALARM)
                .build();
            vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION_PATTERN, 0), attributes);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION_PATTERN, 0), attributes);
        } else {
            vibrator.vibrate(VIBRATION_PATTERN, 0);
        }
        vibrationAutoStopRunnable = () -> stopVibrationIfGeneration(generation);
        AUTO_STOP_HANDLER.postDelayed(vibrationAutoStopRunnable, MAX_ALARM_DURATION_MS);
        return generation;
    }

    public static synchronized void stopVibrationIfGeneration(int generation) {
        if (vibrationGeneration == generation) {
            stopVibration();
        }
    }

    public static synchronized void stopVibration() {
        if (vibrationAutoStopRunnable != null) {
            AUTO_STOP_HANDLER.removeCallbacks(vibrationAutoStopRunnable);
            vibrationAutoStopRunnable = null;
        }
        if (alarmVibrator != null) {
            alarmVibrator.cancel();
            alarmVibrator = null;
        }
    }

    public static synchronized void stopAll() {
        stopSound();
        stopVibration();
        activeAlarmId = 0;
    }

    public static void trackNotification(int id) {
        if (id != 0) activeNotificationIds.add(id);
    }

    public static void untrackNotification(int id) {
        activeNotificationIds.remove(id);
    }

    public static void cancelTrackedNotifications(Context context) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context.getApplicationContext());
        Integer[] ids = activeNotificationIds.toArray(new Integer[0]);
        for (Integer id : ids) {
            if (id != null) manager.cancel(id);
        }
        activeNotificationIds.clear();
    }
}
