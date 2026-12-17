package com.eventschedule.app;

import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.VibrationAttributes;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONException;

public class SystemAlarmActivity extends AppCompatActivity {
    private MediaPlayer mediaPlayer;
    private Vibrator vibrator;
    private int alarmId;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prepareWindow();
        alarmId = getIntent().getIntExtra(SystemAlarmReceiver.EXTRA_ID, 0);
        startAlarmEffects(getIntent());
        setContentView(buildContentView());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        alarmId = intent.getIntExtra(SystemAlarmReceiver.EXTRA_ID, alarmId);
        startAlarmEffects(intent);
        setContentView(buildContentView());
    }

    @Override
    protected void onDestroy() {
        stopAlarmEffects();
        super.onDestroy();
    }

    private void prepareWindow() {
        Window window = getWindow();
        window.addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
            KeyguardManager keyguardManager = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            keyguardManager.requestDismissKeyguard(this, null);
        }
    }

    private View buildContentView() {
        Intent intent = getIntent();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(22), dp(28), dp(22), dp(22));
        root.setBackgroundColor(0xFFF7F7F5);

        TextView badge = new TextView(this);
        badge.setText("事件管家强提醒");
        badge.setTextColor(0xFFEF4444);
        badge.setTextSize(14);
        badge.setGravity(Gravity.CENTER);
        badge.setTypeface(null, 1);
        root.addView(badge, new LinearLayout.LayoutParams(-1, -2));

        TextView title = new TextView(this);
        title.setText(nullToText(intent.getStringExtra(SystemAlarmReceiver.EXTRA_TITLE), "事件提醒"));
        title.setTextColor(0xFF111827);
        title.setTextSize(26);
        title.setTypeface(null, 1);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(12), 0, dp(8));
        root.addView(title, new LinearLayout.LayoutParams(-1, -2));

        TextView body = new TextView(this);
        body.setText(nullToText(intent.getStringExtra(SystemAlarmReceiver.EXTRA_BODY), ""));
        body.setTextColor(0xFF5F6673);
        body.setTextSize(15);
        body.setGravity(Gravity.CENTER);
        body.setPadding(0, 0, 0, dp(16));
        root.addView(body, new LinearLayout.LayoutParams(-1, -2));

        ScrollView scrollView = new ScrollView(this);
        LinearLayout eventList = new LinearLayout(this);
        eventList.setOrientation(LinearLayout.VERTICAL);
        String[] titles = parseEventTitles(intent.getStringExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES));
        if (titles.length == 0) {
            addEventRow(eventList, "查看事件管家中的提醒详情");
        } else {
            for (String item : titles) {
                addEventRow(eventList, item);
            }
        }
        scrollView.addView(eventList);
        LinearLayout.LayoutParams scrollParams = new LinearLayout.LayoutParams(-1, 0, 1);
        scrollParams.setMargins(0, 0, 0, dp(18));
        root.addView(scrollView, scrollParams);

        Button stopButton = new Button(this);
        stopButton.setText("关闭闹钟");
        stopButton.setTextSize(18);
        stopButton.setAllCaps(false);
        stopButton.setOnClickListener((view) -> finishAlarm());
        root.addView(stopButton, new LinearLayout.LayoutParams(-1, dp(54)));

        Button openAppButton = new Button(this);
        openAppButton.setText("打开事件管家");
        openAppButton.setTextSize(16);
        openAppButton.setAllCaps(false);
        openAppButton.setOnClickListener((view) -> {
            Intent main = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(main);
            finishAlarm();
        });
        LinearLayout.LayoutParams openParams = new LinearLayout.LayoutParams(-1, dp(48));
        openParams.setMargins(0, dp(10), 0, 0);
        root.addView(openAppButton, openParams);

        return root;
    }

    private void addEventRow(LinearLayout eventList, String text) {
        TextView row = new TextView(this);
        row.setText(text);
        row.setTextColor(0xFF111827);
        row.setTextSize(16);
        row.setTypeface(null, 1);
        row.setPadding(dp(14), dp(12), dp(14), dp(12));
        row.setBackgroundColor(0xFFFFFFFF);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, 0, 0, dp(8));
        eventList.addView(row, params);
    }

    private void finishAlarm() {
        stopAlarmEffects();
        NotificationManager notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        notificationManager.cancel(alarmId);
        finishAndRemoveTask();
    }

    private void startAlarmEffects(Intent intent) {
        stopAlarmEffects();
        if (intent.getBooleanExtra(SystemAlarmReceiver.EXTRA_SOUND, true)) {
            startSound();
        }
        if (intent.getBooleanExtra(SystemAlarmReceiver.EXTRA_VIBRATION, true)) {
            startVibration();
        }
    }

    private void startSound() {
        try {
            Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmUri == null) {
                alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setDataSource(this, alarmUri);
            mediaPlayer.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            mediaPlayer.setLooping(true);
            mediaPlayer.prepare();
            mediaPlayer.start();
        } catch (Exception ignored) {
            stopSound();
        }
    }

    private void startVibration() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null) return;
        long[] pattern = new long[] { 0, 700, 250, 700, 250, 1000 };
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            VibrationAttributes attributes = new VibrationAttributes.Builder()
                .setUsage(VibrationAttributes.USAGE_ALARM)
                .build();
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), attributes);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), attributes);
        } else {
            vibrator.vibrate(pattern, 0);
        }
    }

    private void stopAlarmEffects() {
        stopSound();
        if (vibrator != null) {
            vibrator.cancel();
            vibrator = null;
        }
    }

    private void stopSound() {
        if (mediaPlayer == null) return;
        try {
            if (mediaPlayer.isPlaying()) {
                mediaPlayer.stop();
            }
        } catch (IllegalStateException ignored) {
            // Already stopped.
        }
        mediaPlayer.release();
        mediaPlayer = null;
    }

    private String[] parseEventTitles(String raw) {
        if (raw == null || raw.isEmpty()) return new String[0];
        try {
            JSONArray array = new JSONArray(raw);
            String[] result = new String[array.length()];
            for (int i = 0; i < array.length(); i++) {
                result[i] = array.optString(i, "");
            }
            return result;
        } catch (JSONException ignored) {
            return new String[] { raw };
        }
    }

    private String nullToText(String value, String fallback) {
        return value == null || value.isEmpty() ? fallback : value;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
