package com.eventschedule.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

public final class PersistentStatusNotification {
    private static final String PREFS = "event_schedule_persistent_status";
    private static final String PAYLOAD_KEY = "payload";
    private static final String CHANNEL_ID = "event_butler_persistent_status_v1";
    private static final int NOTIFICATION_ID = 730001;

    private PersistentStatusNotification() {}

    public static boolean sync(Context context, JSONObject payload) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PAYLOAD_KEY, payload.toString())
            .apply();
        return render(context, payload);
    }

    public static boolean restore(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(PAYLOAD_KEY, "");
        if (raw == null || raw.isEmpty()) return false;
        try {
            return render(context, new JSONObject(raw));
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(PAYLOAD_KEY)
            .apply();
        NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID);
    }

    private static boolean render(Context context, JSONObject payload) {
        createChannel(context);
        int todayCount = payload.optInt("todayCount", 0);
        int pendingCount = payload.optInt("pendingCount", 0);
        int overdueCount = payload.optInt("overdueCount", 0);
        JSONArray items = payload.optJSONArray("items");
        String title = "今日待办 " + todayCount + " 项 · 总待处理 " + pendingCount + " 项";
        if (overdueCount > 0) {
            title += " · 逾期 " + overdueCount;
        }

        NotificationCompat.InboxStyle style = new NotificationCompat.InboxStyle()
            .setBigContentTitle(title)
            .setSummaryText("事件管家");
        StringBuilder compact = new StringBuilder();
        if (items != null) {
            for (int index = 0; index < Math.min(items.length(), 5); index += 1) {
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                String time = item.optString("time", "");
                String itemTitle = item.optString("title", "");
                if (itemTitle.isEmpty()) continue;
                style.addLine((time.isEmpty() ? "" : time + "  ") + "• " + itemTitle);
                if (compact.length() == 0) {
                    compact.append(time).append(time.isEmpty() ? "" : " ").append(itemTitle);
                }
            }
            if (items.length() > 5) {
                style.addLine("还有 " + (items.length() - 5) + " 项今日待办");
            }
        }
        if (compact.length() == 0) {
            compact.append(todayCount > 0 ? "点击查看今日待办" : "今日暂无待办，点击查看全部待办");
            style.addLine("今日暂无待办");
        }

        PendingIntent openEvents = actionIntent(context, MainActivity.ACTION_OPEN_EVENTS, 1);
        PendingIntent openAssistant = actionIntent(context, MainActivity.ACTION_OPEN_ASSISTANT, 2);
        PendingIntent openNotes = actionIntent(context, MainActivity.ACTION_OPEN_NOTES, 3);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(compact.toString())
            .setStyle(style)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setSilent(true)
            .setContentIntent(openEvents)
            .addAction(0, "今日待办", openEvents)
            .addAction(0, "问 AI", openAssistant)
            .addAction(0, "记笔记", openNotes);

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build());
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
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
        channel.setDescription("在通知栏常驻显示今日待办与总待处理数量");
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }
}
