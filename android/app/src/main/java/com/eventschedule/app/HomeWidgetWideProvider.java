package com.eventschedule.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;

public class HomeWidgetWideProvider extends AppWidgetProvider {
    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, HomeWidgetWideProvider.class);
        int[] widgetIds = manager.getAppWidgetIds(provider);
        if (widgetIds == null || widgetIds.length == 0) return;
        HomeWidgetProvider.updateAll(context, manager, widgetIds);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        HomeWidgetProvider.updateAll(context, appWidgetManager, appWidgetIds);
    }

    @Override
    public void onEnabled(Context context) {
        updateAll(context);
    }
}
