package io.github.uzodash.onthemap.watch;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Connects the watch to an account and fetches the route sent to it, with its map. Works only while the app is open. */
final class Link {

    /** Called on the main thread. */
    interface Listener {
        /** The code to enter in the account, or null once that is over. */
        void onCode(String code);

        /** A text to show, or 0 for none. */
        void onNews(int text, Object... values);

        void onNewMap();
    }

    private static final String TAG = "onthemap";
    private static final List<String> FILES = List.of("base.pmtiles", "terrain.pmtiles", "trails.pmtiles");
    private static final int POLL_SECONDS = 4;
    private static final int WIFI_SECONDS = 15;

    /** The server answered, but not with what was asked for. */
    private static final class Refused extends IOException {
        final int status;

        Refused(int status) {
            super("The server returned " + status);
            this.status = status;
        }
    }

    private final Context context;
    private final Listener listener;
    private final SharedPreferences settings;
    private final File folder;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** One thread, so nothing here happens twice at the same time. */
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean open;
    private volatile boolean pairing;
    /** Whether the wearer is waiting for something. Without a connection on a mountain, the map stays free of messages. */
    private volatile boolean expected;

    Link(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        settings = context.getSharedPreferences("link", Context.MODE_PRIVATE);
        folder = new File(context.getExternalFilesDir(null), "sent");
    }

    static boolean available() {
        return !BuildConfig.SERVER_URL.isEmpty();
    }

    boolean connected() {
        return settings.getBoolean("connected", false);
    }

    /** The newest complete map that was sent, or null. */
    File current() {
        String id = settings.getString("map", null);
        File map = id == null ? null : new File(folder, id);
        return map != null && new File(map, "route.json").exists() ? map : null;
    }

    void start() {
        open = true;
        expected = false;
        if (available() && connected()) later(() -> check(false), 0);
    }

    void stop() {
        open = false;
        pairing = false;
    }

    void close() {
        stop();
        worker.shutdownNow();
    }

    /** Asked for by hand, so it always says what it found. */
    void checkNow() {
        expected = true;
        later(() -> check(true), 0);
    }

    void pair() {
        pairing = expected = true;
        later(() -> {
            JSONObject answer = new JSONObject(request(null, "POST", "/api/watch/pair", null, "{}"));
            settings.edit().putString("token", answer.getString("token")).putBoolean("connected", false).apply();
            String code = answer.getString("code");
            tell(() -> listener.onCode(code));
            waitForCode();
        }, 0);
    }

    void stopPairing() {
        pairing = false;
    }

    /** Maps that are no longer shown. */
    void removeOld() {
        File keep = current();
        later(() -> {
            File[] maps = folder.listFiles();
            if (maps == null || keep == null) return;
            for (File map : maps) if (!map.equals(keep) && !map.getName().equals(settings.getString("map", null))) delete(map);
        }, 0);
    }

    private interface Work {
        void run() throws IOException, JSONException;
    }

    private void later(Work work, int seconds) {
        if (worker.isShutdown()) return;
        worker.schedule(() -> {
            if (!open) return;
            try {
                work.run();
            } catch (IOException | JSONException | RuntimeException e) {
                Log.w(TAG, "No answer from the server", e);
                if (!open) return;
                boolean removed = e instanceof Refused && ((Refused) e).status == 401;
                if (removed) settings.edit().remove("token").putBoolean("connected", false).apply();
                if (pairing) tell(() -> listener.onCode(null));
                pairing = false;
                news(removed ? R.string.disconnected : expected ? R.string.no_server : 0);
            }
        }, seconds, TimeUnit.SECONDS);
    }

    private void waitForCode() {
        later(() -> {
            if (!pairing) return;
            if (!new JSONObject(get("/api/watch")).getBoolean("paired")) {
                waitForCode();
                return;
            }
            pairing = false;
            settings.edit().putBoolean("connected", true).apply();
            tell(() -> listener.onCode(null));
            check(true);
        }, POLL_SECONDS);
    }

    private void check(boolean byHand) throws IOException, JSONException {
        if (byHand) news(R.string.checking);
        JSONObject sent = new JSONObject(get("/api/watch")).optJSONObject("sent");
        String status = sent == null ? "" : sent.getString("status");
        if (sent != null && sent.getString("id").equals(settings.getString("map", null)) && current() != null) {
            // Done before, but the server may not have heard.
            if (!sent.getBoolean("delivered")) delivered(sent.getString("id"));
            news(byHand ? R.string.up_to_date : 0);
        } else if (status.equals("waiting") || status.equals("building")) {
            news(R.string.preparing, sent.getString("name"));
            later(() -> check(byHand), POLL_SECONDS);
        } else if (status.equals("ready")) {
            download(sent);
        } else {
            news(byHand ? (status.equals("failed") ? R.string.not_prepared : R.string.nothing_sent) : 0);
        }
    }

    private void download(JSONObject sent) throws IOException, JSONException {
        String id = sent.getString("id");
        JSONObject pack = sent.getJSONObject("pack");
        String area = pack.getString("id");
        // Both become part of a path.
        if (!id.matches("[a-z0-9]+") || !area.matches("[a-z0-9-]+")) throw new IOException("Unexpected answer");
        String name = sent.getString("name");
        expected = true;
        news(R.string.downloading, name, 0);
        File target = new File(folder, id);
        if (!target.isDirectory() && !target.mkdirs()) throw new IOException("Cannot store the map");

        JSONArray files = pack.getJSONArray("files");
        long total = 0;
        for (int i = 0; i < files.length(); i++) total += files.getJSONObject(i).getLong("size");
        byte[] route = get("/api/watch/route").getBytes(StandardCharsets.UTF_8);
        try (Wifi wifi = new Wifi()) {
            long done = 0;
            for (int i = 0; i < files.length(); i++) {
                String file = files.getJSONObject(i).getString("name");
                long size = files.getJSONObject(i).getLong("size");
                if (!FILES.contains(file)) continue;
                File finished = new File(target, file);
                if (finished.length() != size) fetch(wifi.network, "/packs/" + area + "/" + file, finished, size, name, done, total);
                done += size;
            }
        }
        // Last, because it marks the map as complete.
        Files.write(new File(target, "route.json").toPath(), route);
        settings.edit().putString("map", id).apply();
        news(0);
        tell(listener::onNewMap);
        delivered(id);
    }

    private void fetch(Network network, String path, File finished, long size, String name, long before, long total) throws IOException {
        File part = new File(finished.getPath() + ".part");
        HttpURLConnection connection = connect(network, path);
        try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            byte[] buffer = new byte[64 * 1024];
            long read = 0;
            int shown = -1;
            for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) {
                if (!open) throw new IOException("Closed during the download");
                out.write(buffer, 0, n);
                read += n;
                int percent = (int) ((before + read) * 100 / total);
                if (percent != shown) news(R.string.downloading, name, shown = percent);
            }
            if (read != size) throw new IOException(path + " is incomplete");
        } finally {
            connection.disconnect();
        }
        if (!part.renameTo(finished)) throw new IOException("Cannot store " + finished);
    }

    private void delivered(String id) throws IOException, JSONException {
        request(settings.getString("token", null), "POST", "/api/watch/delivered", null, new JSONObject().put("id", id).toString());
    }

    private String get(String path) throws IOException {
        return request(settings.getString("token", null), "GET", path, null, null);
    }

    private HttpURLConnection connect(Network network, String path) throws IOException {
        URL url = new URL(BuildConfig.SERVER_URL + path);
        HttpURLConnection connection = (HttpURLConnection) (network == null ? url.openConnection() : network.openConnection(url));
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        return connection;
    }

    private String request(String token, String method, String path, Network network, String body) throws IOException {
        HttpURLConnection connection = connect(network, path);
        try {
            connection.setRequestMethod(method);
            if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            if (status >= 300) throw new Refused(status);
            if (status == 204) return "";
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[16 * 1024];
                for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) bytes.write(buffer, 0, n);
            }
            return bytes.toString("UTF-8");
        } finally {
            connection.disconnect();
        }
    }

    /** Next to a phone, a watch uses its slow Bluetooth connection unless an app asks for Wi-Fi. */
    private final class Wifi implements AutoCloseable {
        /** Null when there is no Wi-Fi: then the usual connection has to do. */
        final Network network;
        private final ConnectivityManager networks = context.getSystemService(ConnectivityManager.class);
        private final ConnectivityManager.NetworkCallback callback;

        Wifi() {
            CompletableFuture<Network> found = new CompletableFuture<>();
            callback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network available) {
                    found.complete(available);
                }

                @Override
                public void onUnavailable() {
                    found.complete(null);
                }
            };
            networks.requestNetwork(new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), callback, WIFI_SECONDS * 1000);
            network = found.join();
        }

        @Override
        public void close() {
            networks.unregisterNetworkCallback(callback);
        }
    }

    private void news(int text, Object... values) {
        tell(() -> listener.onNews(text, values));
    }

    private void tell(Runnable message) {
        main.post(() -> {
            if (open) message.run();
        });
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File f : inside) delete(f);
        if (!file.delete()) Log.w(TAG, "Cannot delete " + file);
    }
}
