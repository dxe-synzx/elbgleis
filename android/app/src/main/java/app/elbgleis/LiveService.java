package app.elbgleis;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Hält die laufende Fahrt auf dem Sperrbildschirm und die App wach, damit Echtzeiten weiter ankommen. */
public class LiveService extends Service {

    private static final int ID = 4711;
    private static final String CHANNEL = "live", DISMISS = "dismiss";
    static LiveService running;
    /** Weggewischte Fahrt, die nicht von selbst wiederkommen soll. */
    static String dismissed = "";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private String key = "";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && DISMISS.equals(intent.getAction())) {
            dismissed = intent.getStringExtra("key");
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            JSONObject data = new JSONObject(intent.getStringExtra("data"));
            ServiceCompat.startForeground(this, ID, build(data), Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0);
            running = this;
            limit(data);
        } catch (Exception e) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    synchronized void show(JSONObject data) throws JSONException {
        getSystemService(NotificationManager.class).notify(ID, build(data));
        limit(data);
    }

    /** Endet auch dann kurz nach der Ankunft, wenn die Web-App sich nicht mehr meldet. */
    private void limit(JSONObject data) throws JSONException {
        long left = Math.min(6 * 3600000, Math.max(1000, data.getLong("end") + 2 * 60000 - System.currentTimeMillis()));
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::stopSelf, left);
        if (wake == null) wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "elbgleis:live");
        wake.setReferenceCounted(false);
        wake.acquire(left);
        // Meldet sich die Web-App nicht mehr, darf die alte Zeit nicht wie eine frische aussehen.
        if (!data.getString("status").equals(data.getString("stale"))) handler.postDelayed(() -> {
            try {
                show(data.put("status", data.getString("stale")));
            } catch (JSONException e) {
                stopSelf();
            }
        }, 3 * 60000);
    }

    private Notification build(JSONObject d) throws JSONException {
        key = d.getString("key");
        NotificationChannel channel = new NotificationChannel(CHANNEL, d.getString("channel"), NotificationManager.IMPORTANCE_DEFAULT);
        channel.setSound(null, null);
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);

        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        long until = d.getLong("until");
        int progress = d.getInt("progress"), total = 0;
        NotificationCompat.ProgressStyle style = new NotificationCompat.ProgressStyle().setProgress(progress);
        JSONArray segments = d.getJSONArray("segments");
        for (int i = 0; i < segments.length(); i++) {
            JSONObject s = segments.getJSONObject(i);
            total += s.getInt("minutes");
            style.addProgressSegment(new NotificationCompat.ProgressStyle.Segment(s.getInt("minutes")).setColor(Color.parseColor(s.getString("color"))));
        }
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tram)
            .setContentTitle(d.getString("title"))
            .setContentText(d.getString("text"))
            .setSubText(d.getString("status"))
            .setWhen(until)
            .setShowWhen(true)
            .setUsesChronometer(until > System.currentTimeMillis())
            .setChronometerCountDown(true)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setRequestPromotedOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            // Wer auf dem Sperrbildschirm private Inhalte ausblendet, sieht dort nur Ankunft und Countdown, nicht das Ziel.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_tram)
                .setContentTitle(d.getString("channel"))
                .setContentText(d.getString("status"))
                .setWhen(until)
                .setShowWhen(true)
                .setUsesChronometer(until > System.currentTimeMillis())
                .setChronometerCountDown(true)
                .build())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags))
            .setDeleteIntent(PendingIntent.getService(this, 1, new Intent(this, LiveService.class).setAction(DISMISS).putExtra("key", key), flags));
        if (Build.VERSION.SDK_INT >= 36) b.setStyle(style);
        else b.setProgress(total, progress, false);
        return b.build();
    }

    @Override
    public void onDestroy() {
        running = null;
        handler.removeCallbacksAndMessages(null);
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
