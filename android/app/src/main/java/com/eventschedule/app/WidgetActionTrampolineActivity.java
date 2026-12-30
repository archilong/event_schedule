package com.eventschedule.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class WidgetActionTrampolineActivity extends Activity {
    public static final String EXTRA_COMPLETE_EVENT = "widget_complete_event";
    public static final String EXTRA_EVENT_ID = "widgetEventId";
    public static final String EXTRA_EVENT_TITLE = "widgetEventTitle";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent incoming = getIntent();
        boolean complete = incoming != null && incoming.getBooleanExtra(EXTRA_COMPLETE_EVENT, false);
        String eventId = incoming != null ? incoming.getStringExtra(EXTRA_EVENT_ID) : null;
        if (!complete) {
            Intent launch = new Intent(this, MainActivity.class)
                .setAction(MainActivity.ACTION_WIDGET_OPEN_EVENTS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (eventId != null && !eventId.isEmpty()) {
                launch.putExtra("widgetEventId", eventId);
            }
            startActivity(launch);
            finish();
            return;
        }

        String eventTitle = incoming.getStringExtra(EXTRA_EVENT_TITLE);
        markWidgetItemOptimistically(this, eventId);
        new Thread(() -> {
            boolean ok = completeEventOnServer(this, eventId);
            if (!ok) {
                HomeWidgetProvider.restoreLastSyncedPayload(this);
                runOnUiThread(() -> Toast.makeText(
                    this,
                    eventTitle != null && !eventTitle.isEmpty()
                        ? "未能完成「" + eventTitle + "」，请稍后重试"
                        : "网络异常，标记完成未同步",
                    Toast.LENGTH_SHORT
                ).show());
            }
        }).start();
        finish();
    }

    private static void markWidgetItemOptimistically(Context context, String eventId) {
        JSONObject payload = HomeWidgetProvider.readPayload(context);
        if (payload == null || eventId == null) return;
        try {
            HomeWidgetProvider.saveLastSyncedPayload(context, payload);
            JSONArray items = payload.optJSONArray("items");
            if (items == null) return;
            JSONArray next = new JSONArray();
            for (int index = 0; index < items.length(); index += 1) {
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                if (!eventId.equals(item.optString("id", ""))) {
                    next.put(item);
                }
            }
            payload.put("items", next);
            payload.put("pendingCount", Math.max(0, payload.optInt("pendingCount", 0) - 1));
            HomeWidgetProvider.writeLocalPayloadOnly(context, payload);
            HomeWidgetProvider.updateAll(context);
        } catch (Exception ignored) {
            // Ignore malformed payload.
        }
    }

    private static boolean completeEventOnServer(Context context, String eventId) {
        if (eventId == null || eventId.startsWith("local-")) return false;
        HttpURLConnection connection = null;
        try {
            JSONObject payload = HomeWidgetProvider.readPayload(context);
            String token = payload != null ? payload.optString("authToken", "") : "";
            String apiBase = payload != null ? payload.optString("apiBase", "") : "";
            if (apiBase.isEmpty()) apiBase = "https://yulongcao1616-event-schedule-api.hf.space";
            if (token.isEmpty()) return false;
            String urlString = apiBase.replaceAll("/+$", "") + "/events/" + eventId;
            connection = (HttpURLConnection) new URL(urlString).openConnection();
            connection.setRequestMethod("PATCH");
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(15_000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            byte[] body = "{\"status\":\"done\"}".getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body);
            }
            int code = connection.getResponseCode();
            return code >= 200 && code < 300;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
