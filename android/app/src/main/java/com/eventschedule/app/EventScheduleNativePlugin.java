package com.eventschedule.app;

import android.Manifest;
import android.content.pm.ActivityInfo;
import android.media.MediaRecorder;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;

@CapacitorPlugin(
    name = "EventScheduleNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone")
    }
)
public class EventScheduleNativePlugin extends Plugin {
    private MediaRecorder recorder;
    private File outputFile;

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
