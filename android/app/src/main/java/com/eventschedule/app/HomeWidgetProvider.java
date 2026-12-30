package com.eventschedule.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class HomeWidgetProvider extends AppWidgetProvider {
    private static final String PREFS = "event_schedule_home_widget";
    private static final String PAYLOAD_KEY = "payload";
    private static final String PREVIOUS_PAYLOAD_KEY = "previous_payload";
    public static final String ACTION_COMPLETE_WIDGET_EVENT = "com.eventschedule.app.WIDGET_COMPLETE_EVENT";

    public static boolean syncAndUpdate(Context context, JSONObject payload) {
        writeLocalPayloadOnly(context, payload);
        updateAll(context);
        return true;
    }

    static void writeLocalPayloadOnly(Context context, JSONObject payload) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PAYLOAD_KEY, payload.toString())
            .apply();
    }

    static void saveLastSyncedPayload(Context context, JSONObject payload) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PREVIOUS_PAYLOAD_KEY, payload.toString())
            .apply();
    }

    static void restoreLastSyncedPayload(Context context) {
        String previous = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREVIOUS_PAYLOAD_KEY, "");
        if (previous == null || previous.isEmpty()) return;
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(PAYLOAD_KEY, previous)
                .apply();
            updateAll(context);
        } catch (Exception ignored) {
            // Ignore malformed backup payload.
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_COMPLETE_WIDGET_EVENT.equals(intent.getAction())) {
            // Handled by WidgetActionTrampolineActivity; kept for manifest compatibility.
        }
    }

    public static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(PAYLOAD_KEY)
            .apply();
        updateAll(context);
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, HomeWidgetProvider.class);
        int[] widgetIds = manager.getAppWidgetIds(provider);
        updateAll(context, manager, widgetIds);
        HomeWidgetWideProvider.updateAll(context);
    }

    static void updateAll(Context context, AppWidgetManager manager, int[] widgetIds) {
        if (widgetIds == null) return;
        for (int widgetId : widgetIds) {
            updateWidget(context, manager, widgetId);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int widgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, widgetId);
        }
    }

    @Override
    public void onEnabled(Context context) {
        updateAll(context);
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int widgetId) {
        JSONObject payload = readPayload(context);
        int pendingCount = payload == null ? 0 : payload.optInt("pendingCount", 0);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_event_schedule);
        views.setTextViewText(R.id.widget_pending_count, String.valueOf(pendingCount));
        views.setTextViewText(R.id.widget_header_subtitle, pendingCount > 0 ? "最近待完成" : "全部完成");

        Intent serviceIntent = new Intent(context, HomeWidgetService.class);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_event_list, serviceIntent);
        views.setEmptyView(R.id.widget_event_list, R.id.widget_empty);

        PendingIntent openEvents = actionIntent(
            context,
            MainActivity.ACTION_WIDGET_OPEN_EVENTS,
            7401,
            false
        );
        Intent itemTemplateIntent = new Intent(context, WidgetActionTrampolineActivity.class)
            .setAction("com.eventschedule.app.WIDGET_ITEM_ACTION");
        int itemFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            itemFlags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent itemTemplate = PendingIntent.getActivity(context, 7411, itemTemplateIntent, itemFlags);
        PendingIntent createEvent = actionIntent(
            context,
            MainActivity.ACTION_WIDGET_CREATE_EVENT,
            7402,
            false
        );
        PendingIntent aiCreate = actionIntent(
            context,
            MainActivity.ACTION_WIDGET_AI_CREATE,
            7403,
            false
        );

        views.setPendingIntentTemplate(R.id.widget_event_list, itemTemplate);
        views.setOnClickPendingIntent(R.id.widget_empty, openEvents);
        views.setOnClickPendingIntent(R.id.widget_create_button, createEvent);
        views.setOnClickPendingIntent(R.id.widget_ai_button, aiCreate);
        manager.updateAppWidget(widgetId, views);
        manager.notifyAppWidgetViewDataChanged(widgetId, R.id.widget_event_list);
    }

    static JSONObject readPayload(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(PAYLOAD_KEY, "");
        if (raw == null || raw.isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    static String formatTime(Context context, JSONObject item) {
        long at = item.optLong("at", 0L);
        if (at <= 0L) {
            String fallback = item.optString("time", "");
            return fallback.isEmpty() ? "待完成" : fallback;
        }
        long now = System.currentTimeMillis();
        boolean overdue = item.optBoolean("overdue", false) || at < now;
        TimeZone tz = TimeZone.getDefault();
        SimpleDateFormat dayFormat = new SimpleDateFormat("yyyy-MM-dd", Locale.SIMPLIFIED_CHINESE);
        dayFormat.setTimeZone(tz);
        SimpleDateFormat timeFormat = new SimpleDateFormat("HH:mm", Locale.SIMPLIFIED_CHINESE);
        timeFormat.setTimeZone(tz);
        SimpleDateFormat monthDayFormat = new SimpleDateFormat("M月d日", Locale.SIMPLIFIED_CHINESE);
        monthDayFormat.setTimeZone(tz);
        String today = dayFormat.format(new Date(now));
        String tomorrow = dayFormat.format(new Date(now + 24L * 60L * 60L * 1000L));
        String itemDay = dayFormat.format(new Date(at));
        String time = timeFormat.format(new Date(at));
        String prefix = overdue ? "已逾期 · " : "";
        if (today.equals(itemDay)) return prefix + "今天 " + time;
        if (tomorrow.equals(itemDay)) return prefix + "明天 " + time;
        return prefix + monthDayFormat.format(new Date(at)) + " " + time;
    }

    private static PendingIntent actionIntent(
        Context context,
        String action,
        int requestCode,
        boolean mutable
    ) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(action)
            .addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
            );
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= mutable ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, requestCode, intent, flags);
    }
}
