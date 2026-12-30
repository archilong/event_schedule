package com.eventschedule.app;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class HomeWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new HomeWidgetFactory(getApplicationContext());
    }

    private static final class HomeWidgetFactory implements RemoteViewsService.RemoteViewsFactory {
        private final Context context;
        private volatile List<WidgetItem> items = Collections.emptyList();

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
            items = Collections.emptyList();
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            List<WidgetItem> snapshot = items;
            if (position < 0 || position >= snapshot.size()) return null;
            WidgetItem item = snapshot.get(position);
            RemoteViews views = new RemoteViews(
                context.getPackageName(),
                R.layout.widget_event_row
            );
            views.setTextViewText(R.id.widget_event_title, item.title);
            views.setTextViewText(R.id.widget_event_time, item.time);
            Intent rowFillIn = new Intent()
                .putExtra("widgetEventIndex", position)
                .putExtra("widgetEventId", item.id)
                .putExtra(WidgetActionTrampolineActivity.EXTRA_COMPLETE_EVENT, false);
            views.setOnClickFillInIntent(R.id.widget_event_row, rowFillIn);
            Intent completeFillIn = new Intent()
                .putExtra("widgetEventId", item.id)
                .putExtra(WidgetActionTrampolineActivity.EXTRA_EVENT_TITLE, item.title)
                .putExtra(WidgetActionTrampolineActivity.EXTRA_COMPLETE_EVENT, true);
            views.setOnClickFillInIntent(R.id.widget_complete_button, completeFillIn);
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
            List<WidgetItem> next = new ArrayList<>();
            JSONObject payload = HomeWidgetProvider.readPayload(context);
            JSONArray array = payload == null ? null : payload.optJSONArray("items");
            if (array != null) {
                for (int index = 0; index < array.length(); index += 1) {
                    JSONObject item = array.optJSONObject(index);
                    if (item == null) continue;
                    String title = item.optString("title", "");
                    if (title.isEmpty()) continue;
                    String id = item.optString("id", "");
                    next.add(new WidgetItem(
                        id,
                        title,
                        HomeWidgetProvider.formatTime(context, item)
                    ));
                }
            }
            items = Collections.unmodifiableList(next);
        }
    }

    private static final class WidgetItem {
        final String id;
        final String title;
        final String time;

        WidgetItem(String id, String title, String time) {
            this.id = id;
            this.title = title;
            this.time = time;
        }
    }
}
