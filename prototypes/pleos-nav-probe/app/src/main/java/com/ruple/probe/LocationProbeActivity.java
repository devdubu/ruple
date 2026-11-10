package com.ruple.probe;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.EnumSet;
import java.util.UUID;

import ai.pleos.playground.location.fused.FusedLocation;
import ai.pleos.playground.location.fused.listener.FusedLocationListener;
import ai.pleos.playground.location.fused.listener.ProximityAlertListener;
import ai.pleos.playground.location.fused.model.LocationData;
import ai.pleos.playground.location.fused.model.ProximityAlertEvent;
import ai.pleos.playground.location.fused.model.ProximityAlertRequest;
import ai.pleos.playground.location.fused.model.ProximityTransition;

/**
 * Observes the FusedLocation SDK on the emulator. Locations are emulator GPS inputs at public
 * test points; the proximity zone is a public landmark, never a user's place.
 */
public final class LocationProbeActivity extends Activity {
    static final double ZONE_LATITUDE = 37.5665;
    static final double ZONE_LONGITUDE = 126.9780;
    static final float ZONE_RADIUS_METERS = 200f;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String session = UUID.randomUUID().toString();
    private FusedLocation location;
    private File eventFile;
    private TextView summary;
    private TextView output;
    private String alertId;
    private boolean registered;
    private boolean released;
    private boolean destroyed;
    private int locationCount;

    private final FusedLocationListener updates = new FusedLocationListener() {
        @Override public void onChanged(LocationData value) {
            main.post(() -> event("location_changed", locationDetails(value)));
        }
        @Override public void onError(Exception e) { main.post(() -> event("location_error", error(e))); }
    };

    private final FusedLocationListener lastKnown = new FusedLocationListener() {
        @Override public void onChanged(LocationData value) {
            main.post(() -> event("last_known_location", locationDetails(value)));
        }
        @Override public void onError(Exception e) { main.post(() -> event("last_known_error", error(e))); }
    };

    private final ProximityAlertListener proximity = new ProximityAlertListener() {
        @Override public void onRegistered(String id) {
            main.post(() -> { alertId = id; event("proximity_registered", details("alert_id", id)); });
        }
        @Override public void onTransition(ProximityAlertEvent value) {
            main.post(() -> event("proximity_transition", details("alert_id", value.getAlertId(),
                    "transition", String.valueOf(value.getTransition()))));
        }
        @Override public void onError(Exception e) { main.post(() -> event("proximity_error", error(e))); }
    };

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(24, 12, 24, 12);
        TextView title = new TextView(this);
        title.setText("루플레 · Pleos FusedLocation 실측\n시험 구역: 서울시청 반경 200m · 에뮬레이터 GPS 입력만 사용");
        title.setTextSize(20);
        layout.addView(title);
        summary = new TextView(this);
        summary.setTextSize(18);
        layout.addView(summary);
        Button finish = new Button(this);
        finish.setText("관찰 종료·SDK 해제");
        finish.setOnClickListener(v -> finishObservation());
        layout.addView(finish);
        ScrollView scroll = new ScrollView(this);
        output = new TextView(this);
        output.setTextIsSelectable(true);
        output.setTextSize(13);
        scroll.addView(output);
        layout.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);

        eventFile = new File(getNoBackupFilesDir(), "locprobe-" + session + ".jsonl");
        try (FileOutputStream pointer = new FileOutputStream(
                new File(getNoBackupFilesDir(), "latest-location-session.txt"))) {
            pointer.write(eventFile.getName().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IllegalStateException("Cannot create location probe log", e);
        }
        event("app_started", details("sdk", BuildConfig.FUSED_LOCATION_SDK_VERSION,
                "app_version", BuildConfig.VERSION_NAME, "android_api", Build.VERSION.SDK_INT,
                "fingerprint", Build.FINGERPRINT, "model", Build.MODEL,
                "permission_granted", checkSelfPermission("pleos.car.permission.FUSED_LOCATION")
                        == android.content.pm.PackageManager.PERMISSION_GRANTED));
        try {
            location = new FusedLocation(getApplicationContext());
            event("is_supported", details("value", location.isSupported()));
            location.initialize();
            event("sdk_initialize_returned", details());
        } catch (Exception e) {
            event("initialization_exception", error(e));
            return;
        }
        call("getLastKnownLocation", () -> location.getLastKnownLocation(lastKnown));
        call("registerFusedLocationCallback", () -> {
            location.registerFusedLocationCallback(updates);
            registered = true;
        });
        ProximityAlertRequest request = new ProximityAlertRequest(ZONE_LATITUDE, ZONE_LONGITUDE,
                ZONE_RADIUS_METERS, EnumSet.of(ProximityTransition.ENTER, ProximityTransition.EXIT));
        event("proximity_requested", details("latitude", ZONE_LATITUDE, "longitude", ZONE_LONGITUDE,
                "radius_m", ZONE_RADIUS_METERS, "transitions", "ENTER,EXIT"));
        call("addProximityAlert", () -> location.addProximityAlert(request, proximity));
    }

    /** Collector commands: {@code --es command last|finish}. */
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String command = intent.getStringExtra("command");
        event("operator_command", details("command", command));
        if ("last".equals(command) && location != null && !released)
            call("getLastKnownLocation", () -> location.getLastKnownLocation(lastKnown));
        else if ("finish".equals(command)) finishObservation();
    }

    private interface Action { void run(); }

    private void call(String api, Action action) {
        try {
            action.run();
            event("api_returned", details("api", api));
        } catch (Exception e) {
            event("api_exception", with(error(e), "api", api));
        }
    }

    private void finishObservation() {
        if (released) return;
        event("location_observation_finished", details());
        release();
    }

    private void release() {
        if (released || location == null) return;
        released = true;
        try {
            if (alertId != null) location.removeProximityAlert(alertId);
            if (registered) location.unregisterFusedLocationCallback(updates);
            location.release();
            event("sdk_released", details());
        } catch (Exception e) {
            event("release_failed", error(e));
        }
    }

    private JSONObject locationDetails(LocationData value) {
        if (value == null) return details("is_null", true);
        locationCount++;
        return details("is_null", false, "latitude", value.getLatitude(), "longitude", value.getLongitude(),
                "altitude", value.getAltitude(), "heading", value.getHeading(),
                "confidence", value.getConfidence(), "timestampMillis", value.getTimestampMillis(),
                "receipt_minus_timestamp_ms", System.currentTimeMillis() - value.getTimestampMillis());
    }

    private void event(String type, JSONObject data) {
        if (eventFile == null) return;
        try {
            data.put("event", type).put("session_id", session)
                    .put("source", "pleos_fused_location_sdk").put("observed_at", Instant.now().toString())
                    .put("elapsed_ms", SystemClock.elapsedRealtime());
            try (FileOutputStream file = new FileOutputStream(eventFile, true)) {
                file.write((data + "\n").getBytes(StandardCharsets.UTF_8));
            }
            summary.setText((released ? "SDK 해제됨" : "관찰 중") + " · 위치 수신 " + locationCount
                    + "회 · 근접 알림 " + (alertId == null ? "미등록" : "등록됨") + " · 최근 " + type);
            output.append(data.toString(2) + "\n\n");
            Log.i("RupleLocationProbe", type);
        } catch (Exception e) {
            output.append("기록 실패: " + e.getClass().getName() + "\n");
            Log.e("RupleLocationProbe", "Cannot persist observation", e);
        }
    }

    private static JSONObject details(Object... entries) {
        JSONObject result = new JSONObject();
        try {
            for (int i = 0; i < entries.length; i += 2)
                result.put((String) entries[i], entries[i + 1] == null ? JSONObject.NULL : entries[i + 1]);
            return result;
        } catch (JSONException e) { throw new IllegalArgumentException(e); }
    }

    private static JSONObject with(JSONObject data, String key, Object value) {
        try { return data.put(key, value); }
        catch (JSONException e) { throw new IllegalArgumentException(e); }
    }

    private static JSONObject error(Throwable e) {
        return details("error_class", e.getClass().getName(), "message", e.getMessage());
    }

    @Override public void onDestroy() {
        if (!released && location != null) event("activity_destroyed_before_finish", details());
        release();
        destroyed = true;
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
