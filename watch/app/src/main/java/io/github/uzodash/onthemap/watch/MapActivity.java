package io.github.uzodash.onthemap.watch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.Log;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.wear.ambient.AmbientLifecycleObserver;
import androidx.wear.ambient.AmbientLifecycleObserverKt;
import androidx.wear.ongoing.OngoingActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Date;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.maplibre.android.MapLibre;
import org.maplibre.android.camera.CameraUpdateFactory;
import org.maplibre.android.geometry.LatLng;
import org.maplibre.android.geometry.LatLngBounds;
import org.maplibre.android.location.LocationComponent;
import org.maplibre.android.location.LocationComponentActivationOptions;
import org.maplibre.android.location.modes.CameraMode;
import org.maplibre.android.location.modes.RenderMode;
import org.maplibre.android.maps.MapLibreMap;
import org.maplibre.android.maps.MapLibreMapOptions;
import org.maplibre.android.maps.MapView;
import org.maplibre.android.maps.Style;

/** An offline map with one route and the wearer's position. */
public class MapActivity extends ComponentActivity {

    private static final String TAG = "onthemap";
    private static final int NOTIFICATION = 1;
    private static final long GPS_INTERVAL_MS = 2000;
    private static final long NEWS_MS = 6000;
    private static final long NETWORK_INTERVAL_MS = 10_000;
    /** After this long without satellites, a rough position is better than an old one. */
    private static final long GPS_LOST_MS = 30_000;
    private static final double ZOOM_PER_CLICK = 0.4;

    private MapView mapView;
    private MapLibreMap map;
    private Style style;
    private TextView message;
    private TextView clock;
    private TextView news;
    private TextView code;
    private Link link;
    private LocationManager locations;
    private boolean started;
    private boolean ambient;
    private boolean listening;
    private long lastGps = -GPS_LOST_MS;

    private final LocationListener listener = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location location) {
            boolean gps = LocationManager.GPS_PROVIDER.equals(location.getProvider());
            long now = SystemClock.elapsedRealtime();
            if (gps) lastGps = now;
            else if (now - lastGps < GPS_LOST_MS) return;
            show(gps ? 0 : R.string.rough);
            if (locationShown()) map.getLocationComponent().forceLocationUpdate(location);
        }

        @Override
        public void onProviderEnabled(@NonNull String provider) {
            if (LocationManager.GPS_PROVIDER.equals(provider)) show(R.string.searching);
        }

        @Override
        public void onProviderDisabled(@NonNull String provider) {
            if (LocationManager.GPS_PROVIDER.equals(provider)) show(R.string.gps_off);
        }
    };

    private final AmbientLifecycleObserver.AmbientLifecycleCallback ambientCallback =
        new AmbientLifecycleObserver.AmbientLifecycleCallback() {
            @Override
            public void onEnterAmbient(@NonNull AmbientLifecycleObserver.AmbientDetails details) {
                setAmbient(true);
            }

            @Override
            public void onUpdateAmbient() {
                showTime();
            }

            @Override
            public void onExitAmbient() {
                setAmbient(false);
            }
        };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MapLibre.getInstance(this);
        locations = getSystemService(LocationManager.class);
        setContentView(createViews(savedInstanceState));
        getLifecycle().addObserver(AmbientLifecycleObserverKt.AmbientLifecycleObserver(this, ambientCallback));

        link = new Link(this, linkListener);
        boolean fresh = savedInstanceState == null;
        mapView.getMapAsync((ready) -> {
            map = ready;
            map.getUiSettings().setLogoEnabled(false);
            // The credit is always on the screen instead.
            map.getUiSettings().setAttributionEnabled(false);
            map.getUiSettings().setCompassEnabled(false);
            map.getUiSettings().setTiltGesturesEnabled(false);
            map.getUiSettings().setRotateGesturesEnabled(false);
            openMap(fresh);
        });
        registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), (granted) -> {
            keepOpen();
            updateLocation();
        }).launch(new String[] {
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.POST_NOTIFICATIONS
        });
    }

    private final Link.Listener linkListener = new Link.Listener() {
        @Override
        public void onCode(String text) {
            code.setVisibility(text == null ? View.GONE : View.VISIBLE);
            if (text != null) code.setText(getString(R.string.code, text.substring(0, 3) + " " + text.substring(3)));
            keepScreenOn();
        }

        @Override
        public void onNews(int text, Object... values) {
            news.removeCallbacks(hideNews);
            news.setVisibility(text == 0 ? View.GONE : View.VISIBLE);
            if (text != 0) news.setText(getString(text, values));
            // Takes the place of the hint about how to connect.
            if (text != 0 && style == null) show(0);
            downloading = text == R.string.downloading || text == R.string.preparing;
            if (!downloading) news.postDelayed(hideNews, NEWS_MS);
            keepScreenOn();
        }

        @Override
        public void onNewMap() {
            openMap(true);
        }
    };

    private final Runnable hideNews = () -> news.setVisibility(View.GONE);
    private boolean downloading;

    /** The watch would turn the screen off, and with it the connection. */
    private void keepScreenOn() {
        boolean on = downloading || code.getVisibility() == View.VISIBLE;
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void openMap(boolean showArea) {
        if (map == null) return;
        String json = readStyle();
        if (json == null) return;
        show(0);
        if (showArea) {
            if (locationShown()) map.getLocationComponent().setCameraMode(CameraMode.NONE);
            showArea(json);
        }
        map.setStyle(new Style.Builder().fromJson(json), (loaded) -> {
            style = loaded;
            updateLocation();
            link.removeOld();
        });
    }

    private View createViews(Bundle state) {
        FrameLayout root = new FrameLayout(this);
        mapView = new MapView(this, MapLibreMapOptions.createFromAttributes(this).foregroundLoadColor(Color.BLACK));
        mapView.onCreate(state);
        mapView.addOnDidFailLoadingMapListener((error) -> {
            Log.e(TAG, "Map failed: " + error);
            show(R.string.broken_map);
        });
        root.addView(mapView);

        TextView credit = label(7);
        credit.setText(R.string.credit);
        credit.setTextColor(Color.BLACK);
        root.addView(credit, at(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 6));

        message = label(13);
        message.setBackgroundColor(0xcc1b2a24);
        message.setPadding(dp(10), dp(4), dp(10), dp(4));
        message.setMaxWidth(dp(150));
        root.addView(message, at(Gravity.TOP | Gravity.CENTER_HORIZONTAL, 22));

        ImageButton locate = new ImageButton(this);
        locate.setImageResource(R.drawable.ic_locate);
        locate.setBackgroundResource(R.drawable.round_button);
        locate.setContentDescription(getString(R.string.locate));
        locate.setOnClickListener((view) -> follow());
        FrameLayout.LayoutParams place = at(Gravity.END | Gravity.CENTER_VERTICAL, 0);
        place.setMarginEnd(dp(4));
        place.width = place.height = dp(40);
        root.addView(locate, place);

        if (Link.available()) {
            ImageButton receive = new ImageButton(this);
            receive.setImageResource(R.drawable.ic_receive);
            receive.setBackgroundResource(R.drawable.round_button);
            receive.setContentDescription(getString(R.string.receive));
            receive.setOnClickListener((view) -> {
                if (link.connected()) link.checkNow();
                else link.pair();
            });
            FrameLayout.LayoutParams left = at(Gravity.START | Gravity.CENTER_VERTICAL, 0);
            left.setMarginStart(dp(4));
            left.width = left.height = dp(40);
            root.addView(receive, left);
        }

        news = label(13);
        news.setBackgroundColor(0xcc1b2a24);
        news.setPadding(dp(10), dp(4), dp(10), dp(4));
        news.setMaxWidth(dp(150));
        news.setMaxLines(3);
        news.setVisibility(View.GONE);
        root.addView(news, at(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 30));

        code = label(15);
        code.setBackgroundColor(Color.BLACK);
        code.setGravity(Gravity.CENTER);
        code.setPadding(dp(26), 0, dp(26), 0);
        code.setVisibility(View.GONE);
        code.setOnClickListener((view) -> {
            link.stopPairing();
            linkListener.onCode(null);
        });
        root.addView(code);

        clock = label(40);
        clock.setBackgroundColor(Color.BLACK);
        clock.setGravity(Gravity.CENTER);
        clock.setTextColor(0xffb0b0b0);
        root.addView(clock);
        clock.setVisibility(View.GONE);
        show(0);
        return root;
    }

    private TextView label(int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        return view;
    }

    private FrameLayout.LayoutParams at(int gravity, int margin) {
        FrameLayout.LayoutParams params =
            new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, gravity);
        params.setMargins(0, dp(margin), 0, dp(margin));
        return params;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** Shows a text, or none for 0. */
    private void show(int text) {
        message.setVisibility(text == 0 ? View.GONE : View.VISIBLE);
        if (text != 0) message.setText(text);
    }

    /** For the route that was sent last, or else the map copied over by hand. */
    private String readStyle() {
        try {
            File sent = link.current();
            if (sent != null) {
                try (InputStream template = getAssets().open("style.json")) {
                    return SentStyle.of(text(template), sent);
                }
            }
            File folder = new File(getExternalFilesDir(null), "map");
            File file = new File(folder, "style.json");
            if (!file.exists()) {
                show(Link.available() ? R.string.no_route : R.string.no_map);
                return null;
            }
            try (InputStream in = new FileInputStream(file)) {
                return text(in).replace("{folder}", folder.getAbsolutePath());
            }
        } catch (IOException | JSONException e) {
            Log.e(TAG, "Cannot read the map", e);
            show(R.string.broken_map);
            return null;
        }
    }

    private static String text(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) bytes.write(buffer, 0, n);
        return bytes.toString("UTF-8");
    }

    private void showArea(String json) {
        try {
            JSONArray box = new JSONObject(json).getJSONObject("metadata").getJSONArray("view");
            LatLngBounds bounds = LatLngBounds.from(box.getDouble(3), box.getDouble(2), box.getDouble(1), box.getDouble(0));
            map.moveCamera(CameraUpdateFactory.newLatLngBounds(bounds, dp(30)));
        } catch (JSONException e) {
            Log.w(TAG, "The map has no start area", e);
        }
    }

    private boolean allowed() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean locationShown() {
        return map != null && style != null && map.getLocationComponent().isLocationComponentActivated();
    }

    /** GPS and compass only run while the map can be seen, because they use the most battery. */
    @SuppressLint("MissingPermission")
    private void updateLocation() {
        boolean wanted = started && !ambient && style != null && allowed();
        if (style != null && !allowed()) show(R.string.no_permission);
        if (wanted && !locationShown()) {
            LocationComponent component = map.getLocationComponent();
            component.activateLocationComponent(
                LocationComponentActivationOptions.builder(this, style).useDefaultLocationEngine(false).build());
            component.setRenderMode(RenderMode.COMPASS);
        }
        if (locationShown()) map.getLocationComponent().setLocationComponentEnabled(wanted);
        if (wanted == listening) return;
        if (!wanted) {
            locations.removeUpdates(listener);
        } else if (locations.getAllProviders().contains(LocationManager.GPS_PROVIDER)) {
            show(locations.isProviderEnabled(LocationManager.GPS_PROVIDER) ? R.string.searching : R.string.gps_off);
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, GPS_INTERVAL_MS, 0, listener);
            // Wi-Fi or the phone gives a rough position indoors, and before the first satellite fix.
            if (locations.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, NETWORK_INTERVAL_MS, 0, listener);
            }
        } else {
            show(R.string.gps_off);
            return;
        }
        listening = wanted;
    }

    /** Keeps the position in the middle until the map is moved by hand. */
    private void follow() {
        if (!locationShown()) return;
        LocationComponent component = map.getLocationComponent();
        if (component.getLastKnownLocation() == null) return;
        double zoom = Math.max(map.getCameraPosition().zoom, 14);
        component.setCameraMode(CameraMode.TRACKING, 500, zoom, null, null, null);
    }

    /** The bezel, or the crown on other watches. */
    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (event.getAction() != MotionEvent.ACTION_SCROLL || !event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER) || map == null) {
            return super.onGenericMotionEvent(event);
        }
        double change = -event.getAxisValue(MotionEvent.AXIS_SCROLL) * ZOOM_PER_CLICK;
        // Around the middle, so the position stays where it is while following it.
        map.moveCamera(CameraUpdateFactory.zoomBy(change));
        return true;
    }

    /** A nearly black screen between looks: the map itself would light up too many pixels. */
    private void setAmbient(boolean on) {
        ambient = on;
        showTime();
        clock.setVisibility(on ? View.VISIBLE : View.GONE);
        mapView.setVisibility(on ? View.INVISIBLE : View.VISIBLE);
        updateLocation();
    }

    private void showTime() {
        clock.setText(DateFormat.getTimeFormat(this).format(new Date()));
    }

    /** Without an ongoing activity the watch returns to its watch face after a while. */
    private void keepOpen() {
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(
            new NotificationChannel("map", getString(R.string.map_open), NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MapActivity.class), PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, "map")
            .setSmallIcon(R.drawable.ic_locate)
            .setContentTitle(getString(R.string.map_open))
            .setContentIntent(open)
            .setCategory(Notification.CATEGORY_NAVIGATION)
            .setOngoing(true);
        new OngoingActivity.Builder(this, NOTIFICATION, builder)
            .setStaticIcon(R.drawable.ic_locate).setTouchIntent(open).build().apply(this);
        notifications.notify(NOTIFICATION, builder.build());
    }

    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        mapView.onStart();
        link.start();
        updateLocation();
    }

    @Override
    protected void onResume() {
        super.onResume();
        mapView.onResume();
    }

    @Override
    protected void onPause() {
        mapView.onPause();
        super.onPause();
    }

    @Override
    protected void onStop() {
        started = false;
        link.stop();
        linkListener.onCode(null);
        linkListener.onNews(0);
        updateLocation();
        mapView.onStop();
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle state) {
        super.onSaveInstanceState(state);
        mapView.onSaveInstanceState(state);
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        mapView.onLowMemory();
    }

    @Override
    protected void onDestroy() {
        link.close();
        getSystemService(NotificationManager.class).cancel(NOTIFICATION);
        mapView.onDestroy();
        super.onDestroy();
    }
}
