package com.eventschedule.app;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class HomeWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new HomeWidgetFactory(getApplicationContext());
    }

    private static final class HomeWidgetFactory implements RemoteViewsService.RemoteViewsFactory {
        private final Context context;
        private final List<WidgetItem> items = new ArrayList<>();

        HomeWidgetFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            loadItems();
        }

        @Override
        public void onDataSetChanged() {
            loadItems();
        }

        @Override
        public void onDestroy() {
            items.clear();
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= items.size()) return null;
            WidgetItem item = items.get(position);
            RemoteViews views = new RemoteViews(
                context.getPackageName(),
                R.layout.widget_event_row
            );
            views.setTextViewText(R.id.widget_event_title, item.title);
            views.setTextViewText(R.id.widget_event_time, item.time);
            Intent fillIn = new Intent().putExtra("widgetEventIndex", position);
            views.setOnClickFillInIntent(R.id.widget_event_row, fillIn);
            return views;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }

        private void loadItems() {
            items.clear();
            JSONObject payload = HomeWidgetProvider.readPayload(context);
            JSONArray array = payload == null ? null : payload.optJSONArray("items");
            if (array == null) return;
            for (int index = 0; index < array.length(); index += 1) {
                JSONObject item = array.optJSONObject(index);
                if (item == null) continue;
                String title = item.optString("title", "");
                if (title.isEmpty()) continue;
                items.add(new WidgetItem(
                    title,
                    HomeWidgetProvider.formatTime(context, item)
                ));
            }
        }
    }

    private static final class WidgetItem {
        final String title;
        final String time;

        WidgetItem(String title, String time) {
            this.title = title;
            this.time = time;
        }
    }
}
