package io.github.uzodash.onthemap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.OnNmeaMessageListener;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Records where the phone goes, also with the screen off. Android stops the web page in the
 * background, so this writes every point to a file itself. The app reads that file when it is open.
 */
public class TrackService extends Service implements LocationListener, OnNmeaMessageListener {

    private static final String TAG = "TrackService";
    private static final String CHANNEL = "track";
    private static final float WORST_ACCURACY = 50;
    private static final float MIN_STEP = 5;

    static volatile boolean running;

    private LocationManager locations;
    private PowerManager.WakeLock wakeLock;
    private Location last;
    private Double geoidHeight;

    /** One point per line: latitude, longitude, elevation or nothing, seconds since 1970. A "-" starts a new piece. */
    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "track.csv");
    }

    static void stop(Context context) {
        running = false;
        context.stopService(new Intent(context, TrackService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (locations != null) return START_STICKY;
        try {
            ServiceCompat.startForeground(this, 1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            locations = getSystemService(LocationManager.class);
            append("-\n");
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 2000, 0, this, Looper.getMainLooper());
            locations.addNmeaListener(this, new Handler(Looper.getMainLooper()));
        } catch (SecurityException | IllegalStateException | IOException e) {
            // After Android closed the app, it may not let the service use GPS again until the app is opened.
            Log.w(TAG, "Cannot record", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "onthemap:track");
        wakeLock.acquire();
        running = true;
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (locations != null) {
            locations.removeUpdates(this);
            locations.removeNmeaListener(this);
        }
        if (wakeLock != null) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public void onLocationChanged(Location location) {
        if (!running || !location.hasAccuracy() || location.getAccuracy() > WORST_ACCURACY) return;
        // Standing still, GPS wanders within its accuracy. That is not walking.
        if (last != null && location.distanceTo(last) < Math.max(MIN_STEP, location.getAccuracy() * 0.7f)) return;
        String elevation = location.hasAltitude() && geoidHeight != null
            ? String.format(Locale.ROOT, "%.1f", location.getAltitude() - geoidHeight)
            : "";
        try {
            append(String.format(Locale.ROOT, "%.6f,%.6f,%s,%d\n",
                location.getLatitude(), location.getLongitude(), elevation, location.getTime() / 1000));
            last = location;
        } catch (IOException e) {
            Log.e(TAG, "Cannot write a point", e);
        }
    }

    /**
     * Android gives heights above an ideal globe, which in Bulgaria is about 40 m off from height
     * above sea level. The GPS chip reports the difference in its GGA messages.
     */
    @Override
    public void onNmeaMessage(String message, long timestamp) {
        if (message.length() < 6 || !message.startsWith("GGA", 3)) return;
        String[] fields = message.split(",");
        if (fields.length < 12 || fields[11].isEmpty()) return;
        try {
            geoidHeight = Double.parseDouble(fields[11]);
        } catch (NumberFormatException e) {
            Log.w(TAG, "Unreadable GPS message");
        }
    }

    // Without these three, Android versions before 11 crash when GPS is switched on or off.
    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    @SuppressWarnings("deprecation")
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void append(String text) throws IOException {
        try (FileOutputStream out = new FileOutputStream(file(this), true)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private Notification notification() {
        NotificationChannel channel = new NotificationChannel(
            CHANNEL, getString(R.string.track_channel), NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        PendingIntent open = PendingIntent.getActivity(
            this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_track)
            .setContentTitle(getString(R.string.track_recording))
            .setContentIntent(open)
            .setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }
}
