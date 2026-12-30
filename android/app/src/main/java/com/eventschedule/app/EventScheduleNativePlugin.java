package com.eventschedule.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.media.MediaRecorder;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.MimeTypeMap;

import androidx.core.content.FileProvider;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "EventScheduleNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class EventScheduleNativePlugin extends Plugin {
    private static final String ALARM_PREFS = "event_schedule_system_alarms";
    private static final String ALARM_IDS = "alarm_ids";
    private static final String ALARM_PAYLOADS = "alarm_payloads";
    private static final String APK_DOWNLOAD_PROGRESS_EVENT = "apkDownloadProgress";
    private static final long APK_DOWNLOAD_PROGRESS_INTERVAL_MS = 250L;
    private static final long MAX_APK_SIZE_BYTES = 250L * 1024L * 1024L;
    private static final String BUTLER_FILE_PREFS = "event_schedule_butler_files";
    private static final String BUTLER_FILE_METADATA = "files";
    private static final long MAX_BUTLER_FILE_SIZE_BYTES = 100L * 1024L * 1024L;
    private static final long MAX_MARKDOWN_PREVIEW_BYTES = 2L * 1024L * 1024L;
    private MediaRecorder recorder;
    private File outputFile;
    private final List<Integer> scheduledAlarmIds = new ArrayList<>();

    @PluginMethod
    public void startRecording(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        beginRecording(call);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            beginRecording(call);
        } else {
            call.reject("Microphone permission denied");
        }
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        if (recorder == null || outputFile == null) {
            call.reject("Recording has not started");
            return;
        }

        MediaRecorder activeRecorder = recorder;
        File activeFile = outputFile;
        recorder = null;
        outputFile = null;

        try {
            activeRecorder.stop();
        } catch (RuntimeException stopError) {
            activeFile.delete();
            call.reject("Recording was too short");
            return;
        } finally {
            activeRecorder.reset();
            activeRecorder.release();
        }

        try {
            byte[] bytes = readFileBytes(activeFile);
            JSObject result = new JSObject();
            result.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            result.put("mimeType", "audio/mp4");
            result.put("fileName", activeFile.getName());
            activeFile.delete();
            call.resolve(result);
        } catch (IOException error) {
            call.reject("Failed to read recording", error);
        }
    }

    @PluginMethod
    public void cancelRecording(PluginCall call) {
        if (recorder != null) {
            try {
                recorder.stop();
            } catch (RuntimeException ignored) {
                // Short or interrupted recordings can fail to stop cleanly.
            }
            recorder.reset();
            recorder.release();
            recorder = null;
        }
        if (outputFile != null) {
            outputFile.delete();
            outputFile = null;
        }
        call.resolve();
    }

    @PluginMethod
    public void lockLandscape(PluginCall call) {
        getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        call.resolve();
    }

    @PluginMethod
    public void lockPortrait(PluginCall call) {
        getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        call.resolve();
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestStartupPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAliases(new String[] { "microphone", "camera", "notifications" }, call, "startupPermissionCallback");
        } else {
            requestPermissionForAliases(new String[] { "microphone", "camera" }, call, "startupPermissionCallback");
        }
    }

    @PermissionCallback
    private void startupPermissionCallback(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void scheduleSystemAlarms(PluginCall call) {
        JSArray alarms = call.getArray("alarms");
        if (alarms == null) {
            call.reject("alarms is required");
            return;
        }
        cancelKnownSystemAlarms(false);
        int scheduled = 0;
        for (int index = 0; index < alarms.length(); index += 1) {
            try {
                JSObject alarm = JSObject.fromJSONObject(alarms.getJSONObject(index));
                long at = alarm.getLong("at");
                if (at <= System.currentTimeMillis()) continue;
                int id = alarm.getInt("id");
                Intent intent = new Intent(getContext(), SystemAlarmReceiver.class)
                    .setAction(SystemAlarmReceiver.ACTION_SYSTEM_ALARM)
                    .putExtra(SystemAlarmReceiver.EXTRA_ID, id)
                    .putExtra(SystemAlarmReceiver.EXTRA_TITLE, alarm.getString("title"))
                    .putExtra(SystemAlarmReceiver.EXTRA_BODY, alarm.getString("body"))
                    .putExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES, stringifyEventTitles(alarm.optJSONArray("eventTitles")))
                    .putExtra(SystemAlarmReceiver.EXTRA_SOUND, alarm.optBoolean("sound", true))
                    .putExtra(SystemAlarmReceiver.EXTRA_VIBRATION, alarm.optBoolean("vibration", true))
                    .putExtra(SystemAlarmReceiver.EXTRA_REPEATS_DAILY, alarm.optBoolean("repeatsDaily", false))
                    .putExtra(SystemAlarmReceiver.EXTRA_AT, at);
                SystemAlarmReceiver.schedule(getContext(), intent, at);
                scheduledAlarmIds.add(id);
                scheduled += 1;
            } catch (Exception ignored) {
                // Skip malformed alarm entries so one bad reminder does not cancel all reminders.
            }
        }
        saveScheduledAlarmIds();
        saveSystemAlarmPayloads(alarms);
        JSObject result = new JSObject();
        result.put("scheduled", scheduled);
        result.put("exactAllowed", canScheduleExactAlarms());
        result.put("fullScreenAllowed", canUseFullScreenIntent());
        call.resolve(result);
    }

    @PluginMethod
    public void cancelSystemAlarms(PluginCall call) {
        cancelKnownSystemAlarms(true);
        call.resolve();
    }

    @PluginMethod
    public void getWearableStatus(PluginCall call) {
        JSObject result = new JSObject();
        boolean miFitness = isPackageInstalled("com.xiaomi.wearable");
        boolean miFitnessGlobal = isPackageInstalled("com.mi.health");
        result.put("miFitnessInstalled", miFitness);
        result.put("miFitnessGlobalInstalled", miFitnessGlobal);
        result.put("hasCompanionApp", miFitness || miFitnessGlobal);
        result.put("notificationAccessGranted", AlarmNotificationListenerService.isAccessGranted(getContext()));
        result.put("appNotificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        result.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
        result.put("isMiuiOrHyperOs", isMiuiDevice() || isXiaomiDevice());
        call.resolve(result);
    }

    private boolean isPackageInstalled(String packageName) {
        try {
            getContext().getPackageManager().getPackageInfo(packageName, 0);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isXiaomiDevice() {
        String brand = Build.BRAND == null ? "" : Build.BRAND.toLowerCase();
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase();
        return brand.contains("xiaomi") || brand.contains("redmi") || manufacturer.contains("xiaomi");
    }

    @PluginMethod
    public void openWearableCompanionApp(PluginCall call) {
        String[] candidates = new String[] { "com.xiaomi.wearable", "com.mi.health" };
        for (String packageName : candidates) {
            Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(launch);
                call.resolve();
                return;
            }
        }
        try {
            Intent store = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.xiaomi.wearable"));
            store.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(store);
            call.resolve();
        } catch (Exception ignored) {
            call.reject("未安装小米运动健康，请先在应用商店下载并连接小米手环 9");
        }
    }

    @PluginMethod
    public void openNotificationListenerSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Intent detail = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(
                        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        new android.content.ComponentName(getContext(), AlarmNotificationListenerService.class).flattenToString()
                    );
                startSettingsActivity(detail);
            } else {
                startSettingsActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
            }
            call.resolve();
        } catch (Exception firstError) {
            try {
                startSettingsActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
                call.resolve();
            } catch (Exception secondError) {
                openAppDetailsFallback(call, secondError, "无法打开通知使用权设置");
            }
        }
    }

    @PluginMethod
    public void startBandSyncTest(PluginCall call) {
        NotificationManagerCompat.from(getContext()).cancel(AlarmDismissReceiver.TEST_ALARM_ID);
        AlarmDismissReceiver.triggerTestAlarm(getContext());
        JSObject result = new JSObject();
        result.put("appNotificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        result.put("notificationAccessGranted", AlarmNotificationListenerService.isAccessGranted(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void stopAllActiveAlarms(PluginCall call) {
        Intent stop = new Intent(getContext(), AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, AlarmDismissReceiver.TEST_ALARM_ID)
            .putExtra(AlarmDismissReceiver.EXTRA_STOP_ALL, true);
        getContext().sendBroadcast(stop);
        AlarmEffects.cancelTrackedNotifications(getContext());
        AlarmEffects.stopAll();
        call.resolve();
    }

    @PluginMethod
    public void stopBandSyncTest(PluginCall call) {
        Intent stop = new Intent(getContext(), AlarmDismissReceiver.class)
            .setAction(AlarmDismissReceiver.ACTION_DISMISS_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, AlarmDismissReceiver.TEST_ALARM_ID)
            .putExtra(AlarmDismissReceiver.EXTRA_STOP_ALL, true);
        getContext().sendBroadcast(stop);
        call.resolve();
    }

    @PluginMethod
    public void startAlarmVibration(PluginCall call) {
        AlarmEffects.startVibration(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stopAlarmVibration(PluginCall call) {
        AlarmEffects.stopVibration();
        call.resolve();
    }

    @PluginMethod
    public void testAlarmVibration(PluginCall call) {
        int generation = AlarmEffects.startVibration(getContext());
        new Handler(Looper.getMainLooper()).postDelayed(
            () -> AlarmEffects.stopVibrationIfGeneration(generation),
            1800L
        );
        call.resolve();
    }

    @PluginMethod
    public void ensureReminderNotificationChannel(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getContext().getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                    "event_butler_reminder_v1",
                    "事件管家待办提醒",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("用于待办事项的普通提醒，支持声音与震动");
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[] { 0, 420, 180, 420, 180, 720 });
                channel.setSound(
                    Settings.System.DEFAULT_NOTIFICATION_URI,
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                manager.createNotificationChannel(channel);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void syncPersistentNotification(PluginCall call) {
        JSObject payload = call.getData();
        JSObject result = new JSObject();
        result.put("shown", PersistentStatusNotification.sync(getContext(), payload));
        call.resolve(result);
    }

    @PluginMethod
    public void clearPersistentNotification(PluginCall call) {
        PersistentStatusNotification.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void syncHomeWidget(PluginCall call) {
        JSObject payload = call.getData();
        JSObject result = new JSObject();
        result.put("updated", HomeWidgetProvider.syncAndUpdate(getContext(), payload));
        call.resolve(result);
    }

    @PluginMethod
    public void clearHomeWidget(PluginCall call) {
        HomeWidgetProvider.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void consumePendingAction(PluginCall call) {
        String detail = MainActivity.consumePendingActionDetail();
        JSObject result = new JSObject();
        result.put("detail", detail == null ? JSONObject.NULL : detail);
        call.resolve(result);
    }

    @PluginMethod
    public void openSystemAlarmSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && !canUseFullScreenIntent()) {
                intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !canScheduleExactAlarms()) {
                intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Failed to open alarm settings", error);
        }
    }

    @PluginMethod
    public void openAppNotificationSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent = appDetailsIntent();
            }
            startSettingsActivity(intent);
            call.resolve();
        } catch (Exception error) {
            openAppDetailsFallback(call, error, "Failed to open notification settings");
        }
    }

    @PluginMethod
    public void openOverlayPermissionSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
                .setData(Uri.parse("package:" + getContext().getPackageName()));
            startSettingsActivity(intent);
            call.resolve();
        } catch (Exception error) {
            openAppDetailsFallback(call, error, "Failed to open overlay settings");
        }
    }

    @PluginMethod
    public void openMiuiPermissionEditor(PluginCall call) {
        try {
            Intent intent = new Intent("miui.intent.action.APP_PERM_EDITOR")
                .putExtra("extra_pkgname", getContext().getPackageName())
                .putExtra("extra_package_uid", getContext().getApplicationInfo().uid);
            intent.setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity");
            startSettingsActivity(intent);
            call.resolve();
        } catch (Exception firstError) {
            try {
                Intent intent = new Intent("miui.intent.action.APP_PERM_EDITOR")
                    .putExtra("extra_pkgname", getContext().getPackageName());
                intent.setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.AppPermissionsEditorActivity");
                startSettingsActivity(intent);
                call.resolve();
            } catch (Exception secondError) {
                openAppDetailsFallback(call, firstError, "Failed to open MIUI permission editor");
            }
        }
    }

    @PluginMethod
    public void openMiuiAutoStartSettings(PluginCall call) {
        tryStartFirstAvailable(call, "Failed to open MIUI autostart settings", new Intent[] {
            new Intent()
                .setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            new Intent("miui.intent.action.OP_AUTO_START")
                .addCategory(Intent.CATEGORY_DEFAULT),
            appDetailsIntent()
        });
    }

    @PluginMethod
    public void openMiuiPowerSettings(PluginCall call) {
        String packageName = getContext().getPackageName();
        tryStartFirstAvailable(call, "Failed to open MIUI battery settings", new Intent[] {
            new Intent()
                .setClassName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity")
                .putExtra("package_name", packageName)
                .putExtra("package_label", getAppLabel()),
            new Intent()
                .setClassName("com.miui.securitycenter", "com.miui.powercenter.PowerSettings"),
            appDetailsIntent()
        });
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            PowerManager powerManager = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !powerManager.isIgnoringBatteryOptimizations(getContext().getPackageName())) {
                intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            }
            startSettingsActivity(intent);
            call.resolve();
        } catch (Exception error) {
            openAppDetailsFallback(call, error, "Failed to open battery settings");
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            } else {
                intent = appDetailsIntent();
            }
            startSettingsActivity(intent);
            call.resolve();
        } catch (Exception error) {
            openAppDetailsFallback(call, error, "Failed to open install permission settings");
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String sourceUrl = call.getString("url");
        if (sourceUrl == null || (!sourceUrl.startsWith("https://") && !sourceUrl.startsWith("http://"))) {
            call.reject("A valid APK URL is required");
            return;
        }
        if (!canInstallPackages()) {
            call.reject("Install permission is required");
            return;
        }

        new Thread(() -> {
            File apkFile = null;
            try {
                apkFile = downloadApk(sourceUrl, this::emitApkDownloadProgress);
                File finalApkFile = apkFile;
                runOnUiThreadIfAlive(() -> {
                    try {
                        launchApkInstaller(finalApkFile);
                        JSObject result = new JSObject();
                        result.put("installerOpened", true);
                        call.resolve(result);
                    } catch (Exception error) {
                        call.reject("Failed to open the Android installer", error);
                    }
                });
            } catch (Exception error) {
                if (apkFile != null) apkFile.delete();
                runOnUiThreadIfAlive(() -> call.reject("Failed to download the APK", error));
            }
        }, "event-schedule-apk-download").start();
    }

    @PluginMethod
    public void saveBlessingCardImage(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String fileName = call.getString("fileName", "blessing-" + System.currentTimeMillis() + ".png");
        if (dataUrl == null || !dataUrl.startsWith("data:image/")) {
            call.reject("Invalid image data");
            return;
        }
        new Thread(() -> {
            try {
                int comma = dataUrl.indexOf(",");
                byte[] bytes = Base64.decode(comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl, Base64.DEFAULT);
                String safeName = sanitizeFileName(fileName);
                if (!safeName.toLowerCase(java.util.Locale.ROOT).endsWith(".png")) {
                    safeName = safeName + ".png";
                }
                boolean savedToAlbum = false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    android.content.ContentValues values = new android.content.ContentValues();
                    values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeName);
                    values.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
                    values.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/事件管家");
                    android.net.Uri uri = getContext().getContentResolver().insert(
                        android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        values
                    );
                    if (uri != null) {
                        try (java.io.OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                            if (out == null) throw new java.io.IOException("Cannot open album output stream");
                            out.write(bytes);
                        }
                        savedToAlbum = true;
                    }
                }
                if (!savedToAlbum) {
                    // Android 9 and below, or MediaStore insert fallback: write into public Pictures directory
                    java.io.File pictures = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES);
                    java.io.File folder = new java.io.File(pictures, "EventSchedule");
                    if (!folder.exists()) folder.mkdirs();
                    java.io.File target = new java.io.File(folder, safeName);
                    try (java.io.FileOutputStream out = new java.io.FileOutputStream(target)) {
                        out.write(bytes);
                    }
                    android.media.MediaScannerConnection.scanFile(
                        getContext(),
                        new String[] { target.getAbsolutePath() },
                        new String[] { "image/png" },
                        null
                    );
                    savedToAlbum = true;
                }
                JSObject result = new JSObject();
                result.put("saved", savedToAlbum);
                result.put("location", savedToAlbum ? "相册/Pictures/事件管家" : "");
                runOnUiThreadIfAlive(() -> call.resolve(result));
            } catch (Exception error) {
                runOnUiThreadIfAlive(() -> call.reject("保存图片失败：" + error.getMessage(), error));
            }
        }).start();
    }

    @PluginMethod
    public void downloadButlerFile(PluginCall call) {
        String sourceUrl = call.getString("url");
        String token = call.getString("token", "");
        String userId = call.getString("userId");
        String fileId = call.getString("fileId");
        String name = call.getString("name");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String modifiedAt = call.getString("modifiedAt", "");
        if (sourceUrl == null || (!sourceUrl.startsWith("https://") && !sourceUrl.startsWith("http://"))) {
            call.reject("A valid file URL is required");
            return;
        }
        if (userId == null || userId.isBlank() || fileId == null || fileId.isBlank() || name == null || name.isBlank()) {
            call.reject("File metadata is incomplete");
            return;
        }

        new Thread(() -> {
            try {
                File directory = getButlerFilesDirectory();
                String localFileName = fileId.replaceAll("[^A-Za-z0-9_-]", "_") + "-" + sanitizeFileName(name);
                File target = new File(directory, localFileName);
                downloadAuthenticatedFile(sourceUrl, token, target);
                JSObject metadata = new JSObject();
                metadata.put("id", fileId);
                metadata.put("userId", userId);
                metadata.put("name", sanitizeFileName(name));
                metadata.put("mimeType", normalizeMimeType(mimeType, name));
                metadata.put("size", target.length());
                metadata.put("modifiedAt", modifiedAt.isBlank() ? String.valueOf(System.currentTimeMillis()) : modifiedAt);
                metadata.put("localFileName", localFileName);
                saveButlerFileMetadata(metadata);
                runOnUiThreadIfAlive(() -> call.resolve(metadata));
            } catch (Exception error) {
                runOnUiThreadIfAlive(() -> call.reject("Failed to download the generated file", error));
            }
        }, "event-schedule-butler-file-download").start();
    }

    @PluginMethod
    public void listButlerFiles(PluginCall call) {
        String userId = call.getString("userId");
        if (userId == null || userId.isBlank()) {
            call.reject("userId is required");
            return;
        }
        JSArray result = new JSArray();
        JSONArray metadata = loadButlerFileMetadata();
        JSONArray retained = new JSONArray();
        File directory = getButlerFilesDirectory();
        for (int index = 0; index < metadata.length(); index += 1) {
            JSONObject item = metadata.optJSONObject(index);
            if (item == null) continue;
            File file = new File(directory, item.optString("localFileName"));
            if (!file.isFile()) continue;
            retained.put(item);
            if (userId.equals(item.optString("userId"))) {
                result.put(item);
            }
        }
        persistButlerFileMetadata(retained);
        JSObject response = new JSObject();
        response.put("files", result);
        call.resolve(response);
    }

    @PluginMethod
    public void readButlerMarkdown(PluginCall call) {
        String userId = call.getString("userId");
        String fileId = call.getString("fileId");
        try {
            JSONObject metadata = requireButlerFileMetadata(userId, fileId);
            String name = metadata.optString("name").toLowerCase();
            if (!name.endsWith(".md") && !name.endsWith(".markdown")) {
                call.reject("Only Markdown files can be previewed in the app");
                return;
            }
            File file = requireCachedButlerFile(metadata);
            if (file.length() > MAX_MARKDOWN_PREVIEW_BYTES) {
                call.reject("Markdown file is too large to preview");
                return;
            }
            byte[] bytes = readFileBytes(file);
            JSObject result = new JSObject();
            result.put("content", new String(bytes, StandardCharsets.UTF_8));
            result.put("file", metadata);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Failed to read the Markdown file", error);
        }
    }

    @PluginMethod
    public void openButlerFile(PluginCall call) {
        String userId = call.getString("userId");
        String fileId = call.getString("fileId");
        try {
            JSONObject metadata = requireButlerFileMetadata(userId, fileId);
            File file = requireCachedButlerFile(metadata);
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );
            Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, metadata.optString("mimeType", "application/octet-stream"))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(Intent.createChooser(intent, "打开文件"));
            call.resolve();
        } catch (Exception error) {
            call.reject("No compatible app is available to open this file", error);
        }
    }

    @PluginMethod
    public void deleteButlerFile(PluginCall call) {
        String userId = call.getString("userId");
        String fileId = call.getString("fileId");
        try {
            JSONArray metadata = loadButlerFileMetadata();
            JSONArray retained = new JSONArray();
            boolean deleted = false;
            for (int index = 0; index < metadata.length(); index += 1) {
                JSONObject item = metadata.optJSONObject(index);
                if (item == null) continue;
                if (userId != null && fileId != null && userId.equals(item.optString("userId")) && fileId.equals(item.optString("id"))) {
                    File file = new File(getButlerFilesDirectory(), item.optString("localFileName"));
                    deleted = !file.exists() || file.delete();
                    continue;
                }
                retained.put(item);
            }
            persistButlerFileMetadata(retained);
            JSObject result = new JSObject();
            result.put("deleted", deleted);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Failed to delete the cached file", error);
        }
    }

    private File getButlerFilesDirectory() {
        File directory = new File(getContext().getCacheDir(), "butler-files");
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IllegalStateException("Failed to create the generated files cache");
        }
        return directory;
    }

    private void downloadAuthenticatedFile(String sourceUrl, String token, File target) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(sourceUrl).openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(120_000);
        connection.setInstanceFollowRedirects(true);
        if (token != null && !token.isBlank()) {
            connection.setRequestProperty("Authorization", "Bearer " + token);
        }
        File temporary = new File(target.getParentFile(), target.getName() + ".part");
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("File download failed with HTTP " + status);
            }
            long contentLength = connection.getContentLengthLong();
            if (contentLength > MAX_BUTLER_FILE_SIZE_BYTES) {
                throw new IOException("Generated file is too large");
            }
            long downloaded = 0L;
            try (
                BufferedInputStream input = new BufferedInputStream(connection.getInputStream());
                BufferedOutputStream output = new BufferedOutputStream(new FileOutputStream(temporary))
            ) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    downloaded += read;
                    if (downloaded > MAX_BUTLER_FILE_SIZE_BYTES) {
                        throw new IOException("Generated file is too large");
                    }
                    output.write(buffer, 0, read);
                }
            }
            if (downloaded <= 0L) {
                throw new IOException("Downloaded file is empty");
            }
            if (target.exists() && !target.delete()) {
                throw new IOException("Failed to replace the cached file");
            }
            if (!temporary.renameTo(target)) {
                throw new IOException("Failed to finalize the cached file");
            }
        } finally {
            connection.disconnect();
            if (temporary.exists() && !temporary.equals(target)) temporary.delete();
        }
    }

    private synchronized JSONArray loadButlerFileMetadata() {
        String raw = getContext().getSharedPreferences(BUTLER_FILE_PREFS, Context.MODE_PRIVATE)
            .getString(BUTLER_FILE_METADATA, "[]");
        try {
            return new JSONArray(raw == null ? "[]" : raw);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private synchronized void persistButlerFileMetadata(JSONArray metadata) {
        getContext().getSharedPreferences(BUTLER_FILE_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(BUTLER_FILE_METADATA, metadata.toString())
            .apply();
    }

    private synchronized void saveButlerFileMetadata(JSONObject newItem) {
        JSONArray current = loadButlerFileMetadata();
        JSONArray updated = new JSONArray();
        for (int index = 0; index < current.length(); index += 1) {
            JSONObject item = current.optJSONObject(index);
            if (item == null) continue;
            if (newItem.optString("userId").equals(item.optString("userId"))
                && newItem.optString("id").equals(item.optString("id"))) {
                continue;
            }
            updated.put(item);
        }
        updated.put(newItem);
        persistButlerFileMetadata(updated);
    }

    private JSONObject requireButlerFileMetadata(String userId, String fileId) throws IOException {
        if (userId == null || fileId == null) throw new IOException("File identity is required");
        JSONArray metadata = loadButlerFileMetadata();
        for (int index = 0; index < metadata.length(); index += 1) {
            JSONObject item = metadata.optJSONObject(index);
            if (item != null && userId.equals(item.optString("userId")) && fileId.equals(item.optString("id"))) {
                return item;
            }
        }
        throw new IOException("Cached file not found");
    }

    private File requireCachedButlerFile(JSONObject metadata) throws IOException {
        File directory = getButlerFilesDirectory();
        File file = new File(directory, metadata.optString("localFileName"));
        try {
            if (!file.getCanonicalPath().startsWith(directory.getCanonicalPath() + File.separator) || !file.isFile()) {
                throw new IOException("Cached file not found");
            }
        } catch (IOException error) {
            throw new IOException("Cached file not found", error);
        }
        return file;
    }

    private String sanitizeFileName(String value) {
        String name = new File(value == null ? "generated-file" : value).getName();
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (name.isEmpty()) name = "generated-file";
        return name.length() > 120 ? name.substring(0, 120) : name;
    }

    private String normalizeMimeType(String mimeType, String fileName) {
        if (mimeType != null && !mimeType.isBlank() && !"application/octet-stream".equals(mimeType)) {
            return mimeType;
        }
        String extension = MimeTypeMap.getFileExtensionFromUrl(fileName == null ? "" : fileName);
        String detected = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension.toLowerCase());
        return detected == null ? "application/octet-stream" : detected;
    }

    private void cancelKnownSystemAlarms(boolean includeSnoozes) {
        scheduledAlarmIds.clear();
        scheduledAlarmIds.addAll(loadScheduledAlarmIds());
        for (int id : scheduledAlarmIds) {
            SystemAlarmReceiver.cancel(getContext(), id);
            if (includeSnoozes) {
                SystemAlarmReceiver.cancel(getContext(), AlarmDismissReceiver.snoozeIdFor(id));
            }
        }
        scheduledAlarmIds.clear();
        saveScheduledAlarmIds();
        clearSystemAlarmPayloads();
    }

    private boolean canScheduleExactAlarms() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager alarmManager = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        return alarmManager.canScheduleExactAlarms();
    }

    private boolean canUseFullScreenIntent() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager notificationManager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        return notificationManager.canUseFullScreenIntent();
    }

    private JSObject buildPermissionStatus() {
        JSObject status = new JSObject();
        status.put("microphone", permissionGranted(Manifest.permission.RECORD_AUDIO));
        status.put("camera", permissionGranted(Manifest.permission.CAMERA));
        status.put("notifications", notificationsAllowed());
        status.put("exactAlarm", canScheduleExactAlarms());
        status.put("fullScreenIntent", canUseFullScreenIntent());
        status.put("overlay", canDrawOverlays());
        status.put("batteryUnrestricted", isIgnoringBatteryOptimizations());
        status.put("installPackages", canInstallPackages());
        status.put("miui", isMiuiDevice());
        status.put("miuiManualPermissions", !isMiuiDevice());
        status.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
        status.put("sdk", Build.VERSION.SDK_INT);
        return status;
    }

    private boolean permissionGranted(String permission) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean notificationsAllowed() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return permissionGranted(Manifest.permission.POST_NOTIFICATIONS);
    }

    private boolean canDrawOverlays() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return Settings.canDrawOverlays(getContext());
    }

    private boolean isIgnoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager powerManager = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return powerManager.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private boolean canInstallPackages() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private File downloadApk(String sourceUrl, ApkDownloadProgressListener progressListener) throws IOException {
        File directory = new File(getContext().getCacheDir(), "app-updates");
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IOException("Failed to create update directory");
        }
        File apkFile = new File(directory, "event-schedule-update.apk");
        if (apkFile.exists() && !apkFile.delete()) {
            throw new IOException("Failed to replace previous update");
        }

        HttpURLConnection connection = (HttpURLConnection) new URL(sourceUrl).openConnection();
        connection.setInstanceFollowRedirects(true);
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(120_000);
        connection.setRequestProperty("User-Agent", "EventSchedule-Android/" + Build.VERSION.SDK_INT);
        try {
            int responseCode = connection.getResponseCode();
            if (responseCode < 200 || responseCode >= 300) {
                throw new IOException("APK server returned HTTP " + responseCode);
            }
            long totalBytes = connection.getContentLengthLong();
            if (totalBytes > MAX_APK_SIZE_BYTES) {
                throw new IOException("APK is too large");
            }
            progressListener.onProgress(0L, totalBytes, totalBytes > 0L ? 0 : -1);
            try (
                BufferedInputStream input = new BufferedInputStream(connection.getInputStream());
                BufferedOutputStream output = new BufferedOutputStream(new FileOutputStream(apkFile))
            ) {
                byte[] buffer = new byte[32 * 1024];
                long downloadedBytes = 0L;
                long lastProgressAt = System.currentTimeMillis();
                int lastPercent = totalBytes > 0L ? 0 : -1;
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    downloadedBytes += read;
                    if (downloadedBytes > MAX_APK_SIZE_BYTES) {
                        throw new IOException("APK is too large");
                    }
                    output.write(buffer, 0, read);

                    int percent = calculateDownloadPercent(downloadedBytes, totalBytes);
                    long now = System.currentTimeMillis();
                    if (percent != lastPercent || now - lastProgressAt >= APK_DOWNLOAD_PROGRESS_INTERVAL_MS) {
                        progressListener.onProgress(downloadedBytes, totalBytes, percent);
                        lastPercent = percent;
                        lastProgressAt = now;
                    }
                }
                progressListener.onProgress(downloadedBytes, totalBytes > 0L ? totalBytes : downloadedBytes, 100);
            }
        } catch (IOException error) {
            apkFile.delete();
            throw error;
        } finally {
            connection.disconnect();
        }
        if (apkFile.length() == 0) {
            apkFile.delete();
            throw new IOException("Downloaded APK is empty");
        }
        return apkFile;
    }

    private int calculateDownloadPercent(long downloadedBytes, long totalBytes) {
        if (totalBytes <= 0L) return -1;
        return (int) Math.min(100L, downloadedBytes * 100L / totalBytes);
    }

    private void runOnUiThreadIfAlive(Runnable task) {
        android.app.Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        activity.runOnUiThread(() -> {
            if (!activity.isFinishing() && !activity.isDestroyed()) {
                task.run();
            }
        });
    }

    private void emitApkDownloadProgress(long downloadedBytes, long totalBytes, int percent) {
        JSObject progress = new JSObject();
        progress.put("downloadedBytes", downloadedBytes);
        progress.put("totalBytes", totalBytes);
        progress.put("percent", percent);
        runOnUiThreadIfAlive(() -> notifyListeners(APK_DOWNLOAD_PROGRESS_EVENT, progress));
    }

    private interface ApkDownloadProgressListener {
        void onProgress(long downloadedBytes, long totalBytes, int percent);
    }

    private void launchApkInstaller(File apkFile) {
        Uri apkUri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(apkUri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(intent);
    }

    private boolean isMiuiDevice() {
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase();
        return manufacturer.contains("xiaomi") || manufacturer.contains("redmi") || manufacturer.contains("poco");
    }

    private void startSettingsActivity(Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().startActivity(intent);
    }

    private Intent appDetailsIntent() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.parse("package:" + getContext().getPackageName()));
    }

    private void tryStartFirstAvailable(PluginCall call, String message, Intent[] intents) {
        Exception lastError = null;
        for (Intent intent : intents) {
            try {
                startSettingsActivity(intent);
                call.resolve();
                return;
            } catch (Exception error) {
                lastError = error;
            }
        }
        call.reject(message, lastError);
    }

    private String getAppLabel() {
        PackageManager packageManager = getContext().getPackageManager();
        return getContext().getApplicationInfo().loadLabel(packageManager).toString();
    }

    private void openAppDetailsFallback(PluginCall call, Exception originalError, String message) {
        try {
            startSettingsActivity(appDetailsIntent());
            call.resolve();
        } catch (Exception fallbackError) {
            call.reject(message, originalError);
        }
    }

    private String stringifyEventTitles(JSONArray array) {
        return array == null ? "[]" : array.toString();
    }

    private List<Integer> loadScheduledAlarmIds() {
        List<Integer> ids = new ArrayList<>();
        SharedPreferences preferences = getContext().getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(ALARM_IDS, "");
        if (raw == null || raw.isEmpty()) return ids;
        for (String part : raw.split(",")) {
            try {
                ids.add(Integer.parseInt(part));
            } catch (NumberFormatException ignored) {
                // Ignore corrupt entries.
            }
        }
        return ids;
    }

    private void saveScheduledAlarmIds() {
        StringBuilder builder = new StringBuilder();
        for (int index = 0; index < scheduledAlarmIds.size(); index += 1) {
            if (index > 0) builder.append(",");
            builder.append(scheduledAlarmIds.get(index));
        }
        getContext().getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(ALARM_IDS, builder.toString())
            .apply();
    }

    private void saveSystemAlarmPayloads(JSArray alarms) {
        getContext().getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(ALARM_PAYLOADS, alarms.toString())
            .apply();
    }

    private void clearSystemAlarmPayloads() {
        getContext().getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(ALARM_PAYLOADS)
            .apply();
    }

    public static void restoreSavedSystemAlarms(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(ALARM_PAYLOADS, "[]");
        long now = System.currentTimeMillis();
        long dayMs = 24L * 60L * 60L * 1000L;
        JSONArray alarms;
        try {
            alarms = new JSONArray(raw);
        } catch (Exception ignored) {
            preferences.edit().remove(ALARM_PAYLOADS).remove(ALARM_IDS).apply();
            return;
        }
        boolean changed = false;
        for (int index = 0; index < alarms.length(); index += 1) {
            try {
                JSONObject alarm = alarms.getJSONObject(index);
                long at = alarm.optLong("at", 0L);
                if (at <= 0L) continue;
                boolean repeatsDaily = alarm.optBoolean("repeatsDaily", false);
                if (repeatsDaily && at <= now) {
                    long days = ((now - at) / dayMs) + 1L;
                    at = at + days * dayMs;
                    alarm.put("at", at);
                    changed = true;
                }
                if (at <= now) continue;
                Intent intent = intentFromAlarmPayload(context, alarm, at);
                SystemAlarmReceiver.schedule(context, intent, at);
            } catch (Exception ignored) {
                // Skip invalid or unschedulable single alarm without wiping remaining alarms.
            }
        }
        if (changed) {
            preferences.edit().putString(ALARM_PAYLOADS, alarms.toString()).apply();
        }
    }

    public static void updateSavedSystemAlarm(Context context, Intent nextIntent, long at) {
        SharedPreferences preferences = context.getSharedPreferences(ALARM_PREFS, Context.MODE_PRIVATE);
        String raw = preferences.getString(ALARM_PAYLOADS, "[]");
        int id = nextIntent.getIntExtra(SystemAlarmReceiver.EXTRA_ID, 0);
        try {
            JSONArray alarms = new JSONArray(raw);
            for (int index = 0; index < alarms.length(); index += 1) {
                JSONObject alarm = alarms.getJSONObject(index);
                if (alarm.optInt("id") == id) {
                    alarm.put("at", at);
                    preferences.edit().putString(ALARM_PAYLOADS, alarms.toString()).apply();
                    return;
                }
            }
        } catch (Exception ignored) {
            // The next full scheduling pass will rebuild persisted alarms.
        }
    }

    private static Intent intentFromAlarmPayload(Context context, JSONObject alarm, long at) {
        return new Intent(context, SystemAlarmReceiver.class)
            .setAction(SystemAlarmReceiver.ACTION_SYSTEM_ALARM)
            .putExtra(SystemAlarmReceiver.EXTRA_ID, alarm.optInt("id"))
            .putExtra(SystemAlarmReceiver.EXTRA_TITLE, alarm.optString("title"))
            .putExtra(SystemAlarmReceiver.EXTRA_BODY, alarm.optString("body"))
            .putExtra(SystemAlarmReceiver.EXTRA_EVENT_TITLES, alarm.optJSONArray("eventTitles") == null ? "[]" : alarm.optJSONArray("eventTitles").toString())
            .putExtra(SystemAlarmReceiver.EXTRA_SOUND, alarm.optBoolean("sound", true))
            .putExtra(SystemAlarmReceiver.EXTRA_VIBRATION, alarm.optBoolean("vibration", true))
            .putExtra(SystemAlarmReceiver.EXTRA_REPEATS_DAILY, alarm.optBoolean("repeatsDaily", false))
            .putExtra(SystemAlarmReceiver.EXTRA_AT, at);
    }

    private void beginRecording(PluginCall call) {
        if (recorder != null) {
            call.reject("Recording is already running");
            return;
        }

        File directory = new File(getContext().getCacheDir(), "voice-recordings");
        if (!directory.exists() && !directory.mkdirs()) {
            call.reject("Failed to create recording directory");
            return;
        }
        outputFile = new File(directory, "voice-" + System.currentTimeMillis() + ".m4a");

        try {
            recorder = createRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(128000);
            recorder.setOutputFile(outputFile.getAbsolutePath());
            recorder.prepare();
            recorder.start();
            call.resolve();
        } catch (IOException | RuntimeException error) {
            if (recorder != null) {
                recorder.reset();
                recorder.release();
                recorder = null;
            }
            if (outputFile != null) {
                outputFile.delete();
                outputFile = null;
            }
            call.reject("Failed to start native recording", error);
        }
    }

    private MediaRecorder createRecorder() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new MediaRecorder(getContext());
        }
        return new MediaRecorder();
    }

    private byte[] readFileBytes(File file) throws IOException {
        long length = file.length();
        if (length > Integer.MAX_VALUE) {
            throw new IOException("Recording is too large");
        }
        byte[] bytes = new byte[(int) length];
        try (FileInputStream input = new FileInputStream(file)) {
            int offset = 0;
            while (offset < bytes.length) {
                int read = input.read(bytes, offset, bytes.length - offset);
                if (read < 0) {
                    break;
                }
                offset += read;
            }
            if (offset != bytes.length) {
                throw new IOException("Failed to read full recording");
            }
        }
        return bytes;
    }
}
