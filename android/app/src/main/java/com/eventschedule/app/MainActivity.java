package com.eventschedule.app;

import android.os.Bundle;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import androidx.core.content.ContextCompat;
import android.content.Intent;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final String ACTION_OPEN_EVENTS = "com.eventschedule.app.OPEN_EVENTS";
    public static final String ACTION_OPEN_NOTES = "com.eventschedule.app.OPEN_NOTES";
    public static final String ACTION_OPEN_ASSISTANT = "com.eventschedule.app.OPEN_ASSISTANT";
    public static final String ACTION_WIDGET_OPEN_EVENTS = "com.eventschedule.app.WIDGET_OPEN_EVENTS";
    public static final String ACTION_WIDGET_CREATE_EVENT = "com.eventschedule.app.WIDGET_CREATE_EVENT";
    public static final String ACTION_WIDGET_AI_CREATE = "com.eventschedule.app.WIDGET_AI_CREATE";
    private static final Object PENDING_ACTION_LOCK = new Object();
    private static String pendingActionDetail;
    private String pendingNotificationAction;
    private BroadcastReceiver alarmStoppedReceiver;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EventScheduleNativePlugin.class);
        super.onCreate(savedInstanceState);
        captureNotificationAction(getIntent());
        registerAlarmStoppedBridge();
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureNotificationAction(intent);
        dispatchNotificationAction();
    }

    @Override
    public void onDestroy() {
        if (alarmStoppedReceiver != null) {
            try {
                unregisterReceiver(alarmStoppedReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered.
            }
            alarmStoppedReceiver = null;
        }
        super.onDestroy();
    }

    private void registerAlarmStoppedBridge() {
        if (alarmStoppedReceiver != null) return;
        alarmStoppedReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!AlarmDismissReceiver.ACTION_STOP_ALARM_EFFECTS.equals(intent.getAction())) return;
                if (getBridge() == null || getBridge().getWebView() == null) return;
                getBridge().getWebView().post(() -> {
                    if (getBridge() == null || getBridge().getWebView() == null) return;
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('event-schedule-alarm-stopped'));",
                        null
                    );
                });
            }
        };
        ContextCompat.registerReceiver(
            this,
            alarmStoppedReceiver,
            new IntentFilter(AlarmDismissReceiver.ACTION_STOP_ALARM_EFFECTS),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    public void onResume() {
        super.onResume();
        dispatchNotificationAction();
    }

    private void captureNotificationAction(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (ACTION_OPEN_EVENTS.equals(action)
            || ACTION_OPEN_NOTES.equals(action)
            || ACTION_OPEN_ASSISTANT.equals(action)
            || ACTION_WIDGET_OPEN_EVENTS.equals(action)
            || ACTION_WIDGET_CREATE_EVENT.equals(action)
            || ACTION_WIDGET_AI_CREATE.equals(action)) {
            pendingNotificationAction = action;
            setPendingActionDetail(detailForAction(action));
        }
    }

    private void dispatchNotificationAction() {
        if (pendingNotificationAction == null || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        String action = pendingNotificationAction;
        pendingNotificationAction = null;
        String detail = detailForAction(action);
        setPendingActionDetail(detail);
        String script = "(function(){var d=" + detail + ";"
            + "window.__eventSchedulePendingAction=d;"
            + "window.dispatchEvent(new CustomEvent('event-schedule-notification-action',{detail:d}));"
            + "})();";
        webView.postDelayed(() -> {
            if (isDestroyed() || isFinishing() || getBridge() == null) return;
            WebView activeWebView = getBridge().getWebView();
            if (activeWebView != null) {
                activeWebView.evaluateJavascript(script, null);
            }
        }, 350L);
    }

    private static void setPendingActionDetail(String detail) {
        synchronized (PENDING_ACTION_LOCK) {
            pendingActionDetail = detail;
        }
    }

    public static String consumePendingActionDetail() {
        synchronized (PENDING_ACTION_LOCK) {
            String detail = pendingActionDetail;
            pendingActionDetail = null;
            return detail;
        }
    }

    private static String detailForAction(String action) {
        if (ACTION_OPEN_NOTES.equals(action)) {
            return "{\"openView\":\"notes\"}";
        }
        if (ACTION_OPEN_ASSISTANT.equals(action)) {
            return "{\"openAssistant\":true}";
        }
        if (ACTION_WIDGET_CREATE_EVENT.equals(action)) {
            return "{\"openView\":\"events\",\"openCreateEvent\":true}";
        }
        if (ACTION_WIDGET_AI_CREATE.equals(action)) {
            return "{\"openView\":\"events\",\"openAssistant\":true,\"assistantPrompt\":\"帮我创建一个事件\",\"assistantAutoSend\":false}";
        }
        return "{\"openView\":\"events\"}";
    }
}
