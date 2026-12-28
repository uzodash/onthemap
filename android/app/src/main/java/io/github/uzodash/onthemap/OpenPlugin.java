package io.github.uzodash.onthemap;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** Hands files that were opened with or shared to the app to the web page. */
@CapacitorPlugin(name = "Open")
public class OpenPlugin extends Plugin {

    /** Just over the limit in src/routes.ts, so the page sees that a file is too large. */
    private static final long MAX_BYTES = 30_000_001;

    private final List<Uri> waiting = new ArrayList<>();

    @Override
    protected void handleOnNewIntent(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            uris.add(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> many = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (many != null) uris.addAll(many);
        }
        // Only what another app handed over, never a path in this app's own storage.
        uris.removeIf((uri) -> uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()));
        if (uris.isEmpty()) return;
        synchronized (waiting) {
            waiting.addAll(uris);
        }
        notifyListeners("opened", new JSObject());
    }

    /** Copies the waiting files to where the page can read them. The copies last until the next call. */
    @PluginMethod
    public void take(PluginCall call) {
        List<Uri> uris;
        synchronized (waiting) {
            uris = new ArrayList<>(waiting);
            waiting.clear();
        }
        File folder = new File(getContext().getCacheDir(), "opened");
        File[] old = folder.listFiles();
        if (old != null) for (File file : old) file.delete();
        folder.mkdirs();

        JSArray files = new JSArray();
        for (int i = 0; i < uris.size(); i++) {
            JSObject file = new JSObject().put("name", nameOf(uris.get(i)));
            File copy = new File(folder, i + ".gpx");
            try {
                copy(uris.get(i), copy);
                file.put("path", copy.getAbsolutePath());
            } catch (IOException | RuntimeException e) {
                Logger.error("Cannot read an opened file", e);
            }
            files.put(file);
        }
        call.resolve(new JSObject().put("files", files));
    }

    private void copy(Uri uri, File to) throws IOException {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(to)) {
            if (in == null) throw new IOException("Nothing to read");
            byte[] buffer = new byte[65536];
            long left = MAX_BYTES;
            int count;
            while (left > 0 && (count = in.read(buffer, 0, (int) Math.min(buffer.length, left))) > 0) {
                out.write(buffer, 0, count);
                left -= count;
            }
        }
    }

    private String nameOf(Uri uri) {
        String[] columns = { OpenableColumns.DISPLAY_NAME };
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) return cursor.getString(0);
        } catch (RuntimeException e) {
            Logger.warn("No name for an opened file: " + e);
        }
        String last = uri.getLastPathSegment();
        return last == null ? "The file" : last.substring(last.lastIndexOf('/') + 1);
    }
}
