package com.eventschedule.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.service.notification.StatusBarNotification;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

public final class PersistentStatusNotification {
    private static final String PREFS = "event_schedule_persistent_status";
    private static final String PAYLOAD_KEY = "payload";
    private static final String DAY_KEY = "day_key";
    private static final String CHILD_COUNT_KEY = "child_count";
    private static final String CHANNEL_ID = "event_butler_persistent_status_v1";
    private static final String GROUP_KEY = "com.eventschedule.app.TODAY_EVENTS";
    private static final int SUMMARY_NOTIFICATION_ID = 2_000_001;
    private static final int CHILD_NOTIFICATION_ID_BASE = 2_001_000;
    private static final int MAX_CHILD_NOTIFICATIONS = 12;

    private PersistentStatusNotification() {}

    private static String todayKey() {
        java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
        return fmt.format(new java.util.Date());
    }

    public static synchronized boolean sync(Context context, JSONObject payload) {
        String serialized = payload.toString();
        String dayKey = todayKey();
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String previous = preferences.getString(PAYLOAD_KEY, "");
        String previousDay = preferences.getString(DAY_KEY, "");
        if (serialized.equals(previous) && dayKey.equals(previousDay) && hasActiveSummary(context)) {
            return true;
        }
        preferences
            .edit()
            .putString(PAYLOAD_KEY, serialized)
            .putString(DAY_KEY, dayKey)
            .apply();
        return render(context, payload);
    }

    public static synchronized boolean restore(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(PAYLOAD_KEY, "");
        String savedDay = preferences.getString(DAY_KEY, "");
        if (raw == null || raw.isEmpty()) return false;
        if (!savedDay.isEmpty() && !todayKey().equals(savedDay)) {
            return false;
        }
        try {
            return render(context, new JSONObject(raw));
        } catch (Exception ignored) {
            return false;
        }
    }

    public static synchronized void clear(Context context) {
        cancelPreviousChildren(context);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(PAYLOAD_KEY)
            .remove(DAY_KEY)
            .remove(CHILD_COUNT_KEY)
            .apply();
        NotificationManagerCompat.from(context).cancel(SUMMARY_NOTIFICATION_ID);
    }

    private static boolean render(Context context, JSONObject payload) {
        createChannel(context);
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int previousCount = Math.min(
            preferences.getInt(CHILD_COUNT_KEY, 0),
            MAX_CHILD_NOTIFICATIONS
        );

        int todayCount = payload.optInt("todayCount", 0);
        int pendingCount = payload.optInt("pendingCount", 0);
        int overdueCount = payload.optInt("overdueCount", 0);
        JSONArray items = payload.optJSONArray("items");
        String title = "今日待办 " + todayCount + " 项 · 总待处理 " + pendingCount + " 项";
        if (overdueCount > 0) {
            title += " · 逾期 " + overdueCount;
        }

        int itemCount = 0;
        if (items != null) {
            for (int index = 0; index < items.length(); index += 1) {
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                if (!item.optString("title", "").isEmpty()) itemCount += 1;
            }
        }
        String summaryText = itemCount > MAX_CHILD_NOTIFICATIONS
            ? "点击展开查看前 " + MAX_CHILD_NOTIFICATIONS + " 项（共 " + itemCount + " 项）"
            : (itemCount > 0 ? "点击展开查看全部 " + itemCount + " 项" : "今日暂无事件");
        cancelExtraChildren(context, itemCount, previousCount);

        PendingIntent openEvents = actionIntent(context, MainActivity.ACTION_OPEN_EVENTS, 1);
        PendingIntent openAssistant = actionIntent(context, MainActivity.ACTION_OPEN_ASSISTANT, 2);
        PendingIntent openNotes = actionIntent(context, MainActivity.ACTION_OPEN_NOTES, 3);

        NotificationCompat.Builder summary = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(summaryText)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setSilent(true)
            .setGroup(GROUP_KEY)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
            .setContentIntent(openEvents)
            .addAction(0, "今日待办", openEvents)
            .addAction(0, "问 AI", openAssistant)
            .addAction(0, "记笔记", openNotes);

        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        int childCount = 0;
        try {
            manager.notify(SUMMARY_NOTIFICATION_ID, summary.build());
            if (items != null) {
                for (int index = 0; index < items.length(); index += 1) {
                    JSONObject item = items.optJSONObject(index);
                    if (item == null) continue;
                    String itemTitle = item.optString("title", "");
                    if (itemTitle.isEmpty()) continue;
                    if (childCount >= MAX_CHILD_NOTIFICATIONS) break;

                    String time = item.optString("time", "");
                    boolean completed = item.optBoolean("completed", false);
                    boolean overdue = item.optBoolean("overdue", false);
                    String state = completed ? "已完成" : (overdue ? "已逾期" : "待处理");
                    String detail = time.isEmpty() ? state : time + " · " + state;

                    NotificationCompat.Builder child = new NotificationCompat.Builder(context, CHANNEL_ID)
                        .setSmallIcon(context.getApplicationInfo().icon)
                        .setContentTitle(itemTitle)
                        .setContentText(detail)
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(itemTitle + "\n" + detail))
                        .setPriority(NotificationCompat.PRIORITY_LOW)
                        .setCategory(NotificationCompat.CATEGORY_STATUS)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                        .setOngoing(true)
                        .setOnlyAlertOnce(true)
                        .setShowWhen(false)
                        .setSilent(true)
                        .setGroup(GROUP_KEY)
                        .setGroupSummary(false)
                        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
                        .setContentIntent(openEvents);
                    manager.notify(CHILD_NOTIFICATION_ID_BASE + childCount, child.build());
                    childCount += 1;
                }
            }
            preferences
                .edit()
                .putInt(CHILD_COUNT_KEY, childCount)
                .apply();
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private static void cancelPreviousChildren(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int previousCount = Math.min(
            preferences.getInt(CHILD_COUNT_KEY, 0),
            MAX_CHILD_NOTIFICATIONS
        );
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        for (int index = 0; index < previousCount; index += 1) {
            manager.cancel(CHILD_NOTIFICATION_ID_BASE + index);
        }
    }

    private static void cancelExtraChildren(Context context, int keepCount, int previousCount) {
        if (previousCount <= keepCount) return;
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        int cancelUntil = Math.min(previousCount, MAX_CHILD_NOTIFICATIONS);
        for (int index = keepCount; index < cancelUntil; index += 1) {
            manager.cancel(CHILD_NOTIFICATION_ID_BASE + index);
        }
    }

    private static boolean hasActiveSummary(Context context) {
        try {
            for (StatusBarNotification notification : NotificationManagerCompat.from(context).getActiveNotifications()) {
                if (notification.getId() == SUMMARY_NOTIFICATION_ID) return true;
            }
        } catch (Exception ignored) {
            // Fall through and render again if the system cannot report active notifications.
        }
        return false;
    }

    private static PendingIntent actionIntent(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(action)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "待办常驻状态",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("在通知栏常驻显示今日全部事件与待处理数量");
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }
}
