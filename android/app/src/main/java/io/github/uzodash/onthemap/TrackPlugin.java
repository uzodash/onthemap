package io.github.uzodash.onthemap;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

/** What the web page can ask of the recording. */
@CapacitorPlugin(
    name = "Track",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class TrackPlugin extends Plugin {

    private SharedPreferences settings() {
        return getContext().getSharedPreferences("track", Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        String state = TrackService.running ? "recording"
            : !TrackService.file(getContext()).exists() ? "idle"
            : settings().getBoolean("paused", false) ? "paused" : "interrupted";
        call.resolve(new JSObject().put("state", state));
    }

    /** Starts, or continues after a pause. */
    @PluginMethod
    public void start(PluginCall call) {
        boolean askNotifications = Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT;
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAliases(
                askNotifications ? new String[] { "location", "notifications" } : new String[] { "location" }, call, "permitted");
        } else if (askNotifications) {
            requestPermissionForAlias("notifications", call, "permitted");
        } else {
            begin(call);
        }
    }

    @PermissionCallback
    private void permitted(PluginCall call) {
        begin(call);
    }

    private void begin(PluginCall call) {
        // Recording works without notifications, but not without the exact location.
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Not allowed", "NO_PERMISSION");
            return;
        }
        LocationManager locations = getContext().getSystemService(LocationManager.class);
        if (!locations.getAllProviders().contains(LocationManager.GPS_PROVIDER)
            || !locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("GPS is off", "GPS_OFF");
            return;
        }
        settings().edit().putBoolean("paused", false).apply();
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), TrackService.class));
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        settings().edit().putBoolean("paused", true).apply();
        TrackService.stop(getContext());
        call.resolve();
    }

    /** The recording from a byte position on, and where to continue next time. */
    @PluginMethod
    public void read(PluginCall call) {
        long from = call.getInt("from", 0);
        try (RandomAccessFile file = new RandomAccessFile(TrackService.file(getContext()), "r")) {
            byte[] data = new byte[(int) Math.max(0, file.length() - from)];
            file.seek(from);
            file.readFully(data);
            call.resolve(new JSObject().put("text", new String(data, StandardCharsets.UTF_8)).put("next", from + data.length));
        } catch (IOException e) {
            call.reject("Cannot read the recording", e);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        TrackService.stop(getContext());
        File file = TrackService.file(getContext());
        if (file.exists() && !file.delete()) {
            call.reject("Cannot delete the recording");
            return;
        }
        call.resolve();
    }

    /** Asks where to save, because the web view can't download files. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/gpx+xml")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "track.gpx"));
        startActivityForResult(call, create, "saveTo");
    }

    @ActivityCallback
    private void saveTo(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve();
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Cannot write the file", e);
        }
    }
}
