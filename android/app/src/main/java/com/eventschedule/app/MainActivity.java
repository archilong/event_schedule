package com.eventschedule.app;

import android.os.Bundle;
import android.content.Intent;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final String ACTION_OPEN_EVENTS = "com.eventschedule.app.OPEN_EVENTS";
    public static final String ACTION_OPEN_NOTES = "com.eventschedule.app.OPEN_NOTES";
    public static final String ACTION_OPEN_ASSISTANT = "com.eventschedule.app.OPEN_ASSISTANT";
    private String pendingNotificationAction;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EventScheduleNativePlugin.class);
        super.onCreate(savedInstanceState);
        captureNotificationAction(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureNotificationAction(intent);
        dispatchNotificationAction();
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
            || ACTION_OPEN_ASSISTANT.equals(action)) {
            pendingNotificationAction = action;
        }
    }

    private void dispatchNotificationAction() {
        if (pendingNotificationAction == null || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        String action = pendingNotificationAction;
        pendingNotificationAction = null;
        String detail;
        if (ACTION_OPEN_NOTES.equals(action)) {
            detail = "{\"openView\":\"notes\"}";
        } else if (ACTION_OPEN_ASSISTANT.equals(action)) {
            detail = "{\"openAssistant\":true}";
        } else {
            detail = "{\"openView\":\"events\"}";
        }
        String script = "(function(){var d=" + detail + ";"
            + "window.__eventSchedulePendingAction=d;"
            + "window.dispatchEvent(new CustomEvent('event-schedule-notification-action',{detail:d}));"
            + "})();";
        webView.postDelayed(() -> webView.evaluateJavascript(script, null), 350L);
    }
}
