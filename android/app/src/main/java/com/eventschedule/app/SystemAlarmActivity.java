package com.eventschedule.app;

import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.BroadcastReceiver;
import androidx.core.content.ContextCompat;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONException;

public class SystemAlarmActivity extends AppCompatActivity {
    private static final int LIGHT_CARD = 0xFFF9F9FB;
    private static final int DARK_CARD = 0xFF1C1C1E;
    private static final int LIGHT_TEXT = 0xFF1D1D1F;
    private static final int DARK_TEXT = 0xFFF5F5F7;
    private static final int LIGHT_MUTED = 0xFF6E6E73;
    private static final int DARK_MUTED = 0xFFA1A1A6;
    private static final int LIGHT_GROUP = 0xFFF2F2F7;
    private static final int DARK_GROUP = 0xFF2C2C2E;
    private static final int LIGHT_SEPARATOR = 0xFFE5E5EA;
    private static final int DARK_SEPARATOR = 0xFF3A3A3C;
    private static final int APPLE_BLUE = 0xFF0A84FF;

    private MediaPlayer mediaPlayer;
    private Vibrator vibrator;
    private int alarmId;
    private BroadcastReceiver stopReceiver;
    private boolean receiverRegistered;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prepareWindow();
        alarmId = getIntent().getIntExtra(SystemAlarmReceiver.EXTRA_ID, 0);
        registerStopReceiver();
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
        unregisterStopReceiver();
        super.onDestroy();
    }

    private void registerStopReceiver() {
        if (receiverRegistered) return;
        stopReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!AlarmDismissReceiver.ACTION_STOP_ALARM_EFFECTS.equals(intent.getAction())) return;
                int targetId = intent.getIntExtra(SystemAlarmReceiver.EXTRA_ID, 0);
                boolean stopAll = intent.getBooleanExtra(AlarmDismissReceiver.EXTRA_STOP_ALL, false);
                if (stopAll || targetId == 0 || targetId == alarmId) {
                    runOnUiThread(() -> finishAlarm());
                }
            }
        };
        IntentFilter filter = new IntentFilter(AlarmDismissReceiver.ACTION_STOP_ALARM_EFFECTS);
        ContextCompat.registerReceiver(this, stopReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        receiverRegistered = true;
    }

    private void unregisterStopReceiver() {
        if (!receiverRegistered || stopReceiver == null) return;
        try {
            unregisterReceiver(stopReceiver);
        } catch (IllegalArgumentException ignored) {
            // Already unregistered.
        }
        receiverRegistered = false;
        stopReceiver = null;
    }

    private void prepareWindow() {
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
        );
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
            KeyguardManager keyguardManager = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (keyguardManager != null) keyguardManager.requestDismissKeyguard(this, null);
        }
    }

    private View buildContentView() {
        boolean dark = isDarkMode();
        int cardColor = dark ? DARK_CARD : LIGHT_CARD;
        int primaryText = dark ? DARK_TEXT : LIGHT_TEXT;
        int mutedText = dark ? DARK_MUTED : LIGHT_MUTED;
        int groupColor = dark ? DARK_GROUP : LIGHT_GROUP;
        int separatorColor = dark ? DARK_SEPARATOR : LIGHT_SEPARATOR;

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0x73000000);

        FrameLayout container = new FrameLayout(this);
        container.setPadding(dp(20), dp(30), dp(20), dp(30));
        root.addView(container, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(20), dp(22), dp(20), dp(18));
        card.setBackground(strokedRounded(cardColor, dark ? 0x24FFFFFF : 0xD9FFFFFF, 28));
        card.setElevation(dp(20));
        card.setClickable(true);

        int screenWidth = getResources().getDisplayMetrics().widthPixels;
        int cardWidth = Math.min(dp(352), screenWidth - dp(40));
        FrameLayout.LayoutParams cardParams = new FrameLayout.LayoutParams(cardWidth, -2, Gravity.CENTER);
        container.addView(card, cardParams);

        FrameLayout badge = new FrameLayout(this);
        GradientDrawable badgeBackground = new GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            new int[] { 0xFF5AC8FA, APPLE_BLUE, 0xFF5856D6 }
        );
        badgeBackground.setShape(GradientDrawable.OVAL);
        badge.setBackground(badgeBackground);
        badge.setElevation(dp(4));
        ImageView badgeIcon = new ImageView(this);
        badgeIcon.setImageResource(android.R.drawable.ic_lock_idle_alarm);
        badgeIcon.setColorFilter(Color.WHITE);
        badge.addView(badgeIcon, new FrameLayout.LayoutParams(dp(25), dp(25), Gravity.CENTER));
        card.addView(badge, centeredParams(dp(48), dp(48), 0, 0));

        TextView kicker = createText("强提醒", 12, dark ? 0xFF64A8FF : APPLE_BLUE, Typeface.BOLD);
        kicker.setLetterSpacing(0.04f);
        card.addView(kicker, matchParams(0, 8));

        Intent intent = getIntent();
        TextView title = createText(
            nullToText(intent.getStringExtra(SystemAlarmReceiver.EXTRA_TITLE), "事件提醒"),
            22,
            primaryText,
            Typeface.BOLD
        );
        title.setGravity(Gravity.CENTER);
        title.setMaxLines(2);
        title.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(title, matchParams(0, 0));

        String bodyText = nullToText(intent.getStringExtra(SystemAlarmReceiver.EXTRA_BODY), "");
        if (!bodyText.isEmpty()) {
            TextView body = createText(bodyText, 13, mutedText, Typeface.NORMAL);
            body.setGravity(Gravity.CENTER);
            body.setMaxLines(3);
            body.setEllipsize(TextUtils.TruncateAt.END);
            card.addView(body, matchParams(6, 0));
        }

        String[] titles = parseEventTitles(intent.getStringExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES));
        LinearLayout eventGroup = new LinearLayout(this);
        eventGroup.setOrientation(LinearLayout.VERTICAL);
        eventGroup.setPadding(0, dp(4), 0, dp(4));
        eventGroup.setBackground(rounded(groupColor, 16));
        if (titles.length == 0) {
            addEventRow(eventGroup, "查看事件管家中的提醒详情", primaryText, APPLE_BLUE, false, separatorColor);
        } else {
            for (int index = 0; index < titles.length; index += 1) {
                addEventRow(
                    eventGroup,
                    titles[index],
                    primaryText,
                    APPLE_BLUE,
                    index < titles.length - 1,
                    separatorColor
                );
            }
        }

        ScrollView scrollView = new ScrollView(this);
        scrollView.setFillViewport(false);
        scrollView.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        scrollView.addView(eventGroup, new ScrollView.LayoutParams(-1, -2));
        int listHeight = titles.length > 4 ? dp(214) : -2;
        card.addView(scrollView, matchParams(14, 16, listHeight));

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);

        TextView openButton = createActionButton("打开事件管家", APPLE_BLUE, Color.WHITE);
        openButton.setElevation(dp(2));
        openButton.setOnClickListener((view) -> {
            Intent main = new Intent(this, MainActivity.class)
                .setAction(MainActivity.ACTION_OPEN_EVENTS)
                .addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                );
            startActivity(main);
            finishAlarm();
        });
        LinearLayout.LayoutParams openParams = new LinearLayout.LayoutParams(0, dp(46), 1f);
        openParams.setMargins(0, 0, dp(5), 0);
        actions.addView(openButton, openParams);

        TextView closeButton = createActionButton(
            "关闭提醒",
            dark ? 0xFF2C2C2E : 0xFFE9E9EE,
            dark ? 0xFF64A8FF : APPLE_BLUE
        );
        closeButton.setOnClickListener((view) -> finishAlarm());
        LinearLayout.LayoutParams closeParams = new LinearLayout.LayoutParams(0, dp(46), 1f);
        closeParams.setMargins(dp(5), 0, 0, 0);
        actions.addView(closeButton, closeParams);
        card.addView(actions, matchParams(0, 0));

        return root;
    }

    private void addEventRow(
        LinearLayout eventGroup,
        String text,
        int textColor,
        int accentColor,
        boolean withSeparator,
        int separatorColor
    ) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(12), dp(9), dp(12), dp(9));

        TextView dot = createText("•", 17, accentColor, Typeface.BOLD);
        dot.setGravity(Gravity.CENTER);
        row.addView(dot, new LinearLayout.LayoutParams(dp(18), -2));

        TextView label = createText(text, 14, textColor, Typeface.BOLD);
        label.setMaxLines(2);
        label.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(0, -2, 1f);
        labelParams.setMargins(dp(5), 0, 0, 0);
        row.addView(label, labelParams);
        eventGroup.addView(row, new LinearLayout.LayoutParams(-1, -2));

        if (withSeparator) {
            View separator = new View(this);
            separator.setBackgroundColor(separatorColor);
            LinearLayout.LayoutParams separatorParams = new LinearLayout.LayoutParams(-1, dp(1));
            separatorParams.setMargins(dp(34), 0, 0, 0);
            eventGroup.addView(separator, separatorParams);
        }
    }

    private TextView createActionButton(String label, int backgroundColor, int textColor) {
        TextView button = createText(label, 15, textColor, Typeface.BOLD);
        button.setGravity(Gravity.CENTER);
        button.setBackground(rounded(backgroundColor, 14));
        button.setClickable(true);
        button.setFocusable(true);
        button.setMinHeight(dp(46));
        return button;
    }

    private TextView createText(String text, int sizeSp, int color, int style) {
        TextView textView = new TextView(this);
        textView.setText(text);
        textView.setTextSize(sizeSp);
        textView.setTextColor(color);
        textView.setTypeface(Typeface.create("sans-serif", style));
        textView.setIncludeFontPadding(false);
        textView.setLineSpacing(0f, 1.15f);
        return textView;
    }

    private LinearLayout.LayoutParams matchParams(int topDp, int bottomDp) {
        return matchParams(topDp, bottomDp, -2);
    }

    private LinearLayout.LayoutParams matchParams(int topDp, int bottomDp, int height) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, height);
        params.setMargins(0, dp(topDp), 0, dp(bottomDp));
        return params;
    }

    private LinearLayout.LayoutParams centeredParams(int width, int height, int topDp, int bottomDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height);
        params.gravity = Gravity.CENTER_HORIZONTAL;
        params.setMargins(0, dp(topDp), 0, dp(bottomDp));
        return params;
    }

    private GradientDrawable rounded(int color, float radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dpF(radiusDp));
        return drawable;
    }

    private GradientDrawable strokedRounded(int color, int strokeColor, float radiusDp) {
        GradientDrawable drawable = rounded(color, radiusDp);
        drawable.setStroke(Math.max(1, dp(1)), strokeColor);
        return drawable;
    }

    private boolean isDarkMode() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private void finishAlarm() {
        stopAlarmEffects();
        NotificationManager notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (notificationManager != null) notificationManager.cancel(alarmId);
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
            vibrator = manager == null ? null : manager.getDefaultVibrator();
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

    private float dpF(float value) {
        return value * getResources().getDisplayMetrics().density;
    }
}
