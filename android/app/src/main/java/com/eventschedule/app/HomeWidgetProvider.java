package com.eventschedule.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class HomeWidgetProvider extends AppWidgetProvider {
    private static final String PREFS = "event_schedule_home_widget";
    private static final String PAYLOAD_KEY = "payload";
    private static final TimeZone DISPLAY_TIME_ZONE = TimeZone.getTimeZone("Asia/Shanghai");

    public static boolean syncAndUpdate(Context context, JSONObject payload) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PAYLOAD_KEY, payload.toString())
            .apply();
        updateAll(context);
        return true;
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
        JSONArray items = payload == null ? null : payload.optJSONArray("items");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_event_schedule);
        views.setTextViewText(R.id.widget_pending_count, String.valueOf(pendingCount));
        views.setTextViewText(R.id.widget_header_subtitle, pendingCount > 0 ? "最近待完成" : "全部完成");

        boolean hasFirst = bindItem(context, views, items, 0);
        boolean hasSecond = bindItem(context, views, items, 1);
        views.setViewVisibility(R.id.widget_empty, hasFirst || hasSecond ? View.GONE : View.VISIBLE);

        PendingIntent openEvents = actionIntent(context, MainActivity.ACTION_WIDGET_OPEN_EVENTS, 7401);
        PendingIntent createEvent = actionIntent(context, MainActivity.ACTION_WIDGET_CREATE_EVENT, 7402);
        PendingIntent aiCreate = actionIntent(context, MainActivity.ACTION_WIDGET_AI_CREATE, 7403);

        views.setOnClickPendingIntent(R.id.widget_events_area, openEvents);
        views.setOnClickPendingIntent(R.id.widget_empty, openEvents);
        views.setOnClickPendingIntent(R.id.widget_event_row_1, openEvents);
        views.setOnClickPendingIntent(R.id.widget_event_row_2, openEvents);
        views.setOnClickPendingIntent(R.id.widget_create_button, createEvent);
        views.setOnClickPendingIntent(R.id.widget_ai_button, aiCreate);
        manager.updateAppWidget(widgetId, views);
    }

    private static boolean bindItem(Context context, RemoteViews views, JSONArray items, int index) {
        int rowId = index == 0 ? R.id.widget_event_row_1 : R.id.widget_event_row_2;
        int titleId = index == 0 ? R.id.widget_event_title_1 : R.id.widget_event_title_2;
        int timeId = index == 0 ? R.id.widget_event_time_1 : R.id.widget_event_time_2;
        JSONObject item = items != null && index < items.length() ? items.optJSONObject(index) : null;
        String title = item == null ? "" : item.optString("title", "");
        if (title.isEmpty()) {
            views.setViewVisibility(rowId, View.GONE);
            return false;
        }
        views.setViewVisibility(rowId, View.VISIBLE);
        views.setTextViewText(titleId, title);
        views.setTextViewText(timeId, formatTime(context, item));
        return true;
    }

    private static String formatTime(Context context, JSONObject item) {
        long at = item.optLong("at", 0L);
        if (at <= 0L) {
            String fallback = item.optString("time", "");
            return fallback.isEmpty() ? "待完成" : fallback;
        }
        long now = System.currentTimeMillis();
        SimpleDateFormat dayFormat = new SimpleDateFormat("yyyy-MM-dd", Locale.SIMPLIFIED_CHINESE);
        dayFormat.setTimeZone(DISPLAY_TIME_ZONE);
        SimpleDateFormat timeFormat = new SimpleDateFormat("HH:mm", Locale.SIMPLIFIED_CHINESE);
        timeFormat.setTimeZone(DISPLAY_TIME_ZONE);
        SimpleDateFormat monthDayFormat = new SimpleDateFormat("M月d日", Locale.SIMPLIFIED_CHINESE);
        monthDayFormat.setTimeZone(DISPLAY_TIME_ZONE);
        String today = dayFormat.format(new Date(now));
        String tomorrow = dayFormat.format(new Date(now + 24L * 60L * 60L * 1000L));
        String itemDay = dayFormat.format(new Date(at));
        String time = timeFormat.format(new Date(at));
        if (today.equals(itemDay)) return "今天 " + time;
        if (tomorrow.equals(itemDay)) return "明天 " + time;
        return monthDayFormat.format(new Date(at)) + " " + time;
    }

    private static JSONObject readPayload(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(PAYLOAD_KEY, "");
        if (raw == null || raw.isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static PendingIntent actionIntent(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(action)
            .addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
            );
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
