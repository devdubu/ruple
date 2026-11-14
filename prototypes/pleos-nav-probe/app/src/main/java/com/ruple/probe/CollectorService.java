package com.ruple.probe;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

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
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentSkipListSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import ai.pleos.playground.location.fused.FusedLocation;
import ai.pleos.playground.location.fused.listener.FusedLocationListener;
import ai.pleos.playground.location.fused.listener.ProximityAlertListener;
import ai.pleos.playground.location.fused.model.LocationData;
import ai.pleos.playground.location.fused.model.ProximityAlertEvent;
import ai.pleos.playground.location.fused.model.ProximityAlertRequest;
import ai.pleos.playground.location.fused.model.ProximityTransition;
import ai.pleos.playground.navi.constants.NaviErrorCode;
import ai.pleos.playground.navi.data.BookmarkInfo;
import ai.pleos.playground.navi.data.DestinationInfo;
import ai.pleos.playground.navi.data.RecentDestinationInfo;
import ai.pleos.playground.navi.data.RouteStartInfo;
import ai.pleos.playground.navi.helper.NaviHelper;
import ai.pleos.playground.navi.helper.listener.NaviHelperEventListener;
import ai.pleos.playground.vehicle.Vehicle;
import ai.pleos.playground.vehicle.api.Door;
import ai.pleos.playground.vehicle.api.EvBattery;
import ai.pleos.playground.vehicle.api.Fuel;
import ai.pleos.playground.vehicle.api.Gear;
import ai.pleos.playground.vehicle.api.HVAC;
import ai.pleos.playground.vehicle.api.Odometer;
import ai.pleos.playground.vehicle.api.Safety;
import ai.pleos.playground.vehicle.api.model.area.DoorArea;
import ai.pleos.playground.vehicle.api.model.area.SeatArea;
import ai.pleos.playground.vehicle.constant.area.DoorValue;
import ai.pleos.playground.vehicle.constant.area.SeatValue;
import ai.pleos.playground.vehicle.constant.control.OilLevelState;
import ai.pleos.playground.vehicle.constant.control.VehicleGear;
import ai.pleos.playground.vehicle.listener.DistanceDrivenListener;
import ai.pleos.playground.vehicle.listener.EvBatteryStateOfChargeListener;
import ai.pleos.playground.vehicle.listener.GearSelectionListener;
import ai.pleos.playground.vehicle.listener.RangeRemainingListener;
import kotlin.Unit;
import kotlin.jvm.functions.Function1;

/**
 * Sends what the Pleos SDKs actually deliver to the track A server (contracts/drafts/context-evidence-ingest).
 * Emulator only: values are stored as test data. It reports observations and never interprets them or controls the car.
 * A foreground service, because collection has to go on while another screen is showing.
 */
public final class CollectorService extends Service {
    private static final String TAG = "RupleCollector";
    /** The host machine as seen from the Android emulator. */
    private static final String DEFAULT_SERVER = "http://10.0.2.2:3001";
    private static final String ORIGIN = "emulator_live";
    private static final String KEY_STARTED = "started";
    private static final String KEY_SERVER = "server";
    /** Waits between tries while the server does not answer; the last one repeats. */
    private static final long[] BACKOFF_MS = {3_000, 10_000, 30_000, 60_000, 300_000};
    /** About two weeks of a parked car's once-a-minute readings. Past this the oldest record is given up and counted. */
    private static final int OUTBOX_LIMIT = 20_000;
    private static final long READ_EVERY_MS = 60_000;
    private static final String CHANNEL = "ruple-collector";
    private static final int NOTIFICATION = 1;
    private static final int LOG_LINES = 300;
    private static final ArrayDeque<String> LOG = new ArrayDeque<>();
    private static volatile String statusLine = "시작 전";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final Map<String, String> lastSent = new HashMap<>();
    private final Set<String> watchedZones = new HashSet<>();
    private final DoorArea allDoors = new DoorArea(DoorValue.ROW_1_LEFT, DoorValue.ROW_1_RIGHT,
            DoorValue.ROW_2_LEFT, DoorValue.ROW_2_RIGHT);
    private final SeatArea driverSeat = new SeatArea(SeatValue.ROW_1_LEFT);
    private String server;
    /** Events not yet answered by the server, one file each, named so that sorting gives the order they happened in. */
    private File outbox;
    private final ConcurrentSkipListSet<String> pending = new ConcurrentSkipListSet<>();
    private final Object wake = new Object();
    private long sequence;
    private volatile boolean zonesWanted;
    private NaviHelper navi;
    private FusedLocation location;
    private Vehicle vehicle;
    private Odometer odometer;
    private EvBattery battery;
    private Gear gear;
    private Fuel fuel;
    private Safety safety;
    private Door door;
    private HVAC hvac;
    private volatile boolean stopped;
    private boolean started;
    private boolean bookmarksSent;
    private boolean recentSent;
    private boolean awaitingDestination;
    private volatile Long lastFixMillis;
    private int sentCount;
    private int droppedCount;

    private final NaviHelperEventListener naviListener = new NaviHelperEventListener() {
        @Override public void onBookmarkInfo(List<BookmarkInfo> values) { main.post(() -> sendBookmarks(values)); }
        @Override public void onRecentDestinationInfo(List<RecentDestinationInfo> values) { main.post(() -> sendRecent(values)); }
        @Override public void onBookMarkChanged() { main.post(() -> call("bookmarks", () -> navi.getBookmarkInfo())); }
        @Override public void onRouteStarted(RouteStartInfo value) {
            main.post(() -> {
                send(intent("route_started").putOpt("destinationName", value.getName())
                        .putOpt("plannedDurationS", value.getDuration()).putOpt("plannedDistanceM", value.getDistance()).build());
                awaitingDestination = true;
                // The start callback carries no place identifier, so the destination is read right after it.
                call("destination", () -> navi.getDestinationInfo());
            });
        }
        // onRouteEnded arrives together with onRouteStarted (2026-11-02 measurement), so it says nothing about the end.
        @Override public void onRouteCancelled() { main.post(() -> send(intent("route_cancelled").build())); }
        @Override public void onDestinationInfo(DestinationInfo value) {
            main.post(() -> {
                if (!awaitingDestination) return;
                awaitingDestination = false;
                try {
                    send(intent("destination_read").putOpt("destination", place(value.getName(), value.getAddress(),
                            value.getLatitude(), value.getLongitude(), value.getPoiId(), value.getPoiSubId(), value.getPoiProvider())).build());
                } catch (JSONException e) { log("destination_payload_failed " + e.getMessage()); }
                refreshZones();
            });
        }
        @Override public void onError(NaviErrorCode code) { main.post(() -> log("navi_error " + code)); }
    };

    private final FusedLocationListener locationUpdates = new FusedLocationListener() {
        @Override public void onChanged(LocationData value) { lastFixMillis = value.getTimestampMillis(); }
        @Override public void onError(Exception e) { main.post(() -> log("location_error " + e.getMessage())); }
    };

    private final DistanceDrivenListener distanceListener = new DistanceDrivenListener() {
        @Override public void onDistanceDrivenUpdated(Float value) { number("odometer_km", value, "km"); }
        @Override public void onFailed(Exception e) { failed("odometer_km", e); }
    };
    private final RangeRemainingListener rangeListener = new RangeRemainingListener() {
        @Override public void onRangeRemainingChanged(Float value) { number("range_remaining_m", value, "m"); }
        @Override public void onFailed(Exception e) { failed("range_remaining_m", e); }
    };
    private final EvBatteryStateOfChargeListener socListener = new EvBatteryStateOfChargeListener() {
        @Override public void onEvBatteryStateOfChargeUpdated(Integer value) { number("ev_soc_percent", value, "%"); }
        @Override public void onFailed(Exception e) { failed("ev_soc_percent", e); }
    };
    /** When the gear listener last fired (System.nanoTime), so a periodic read that raced it is dropped. */
    private volatile long gearHeardAt = System.nanoTime();
    private final GearSelectionListener gearListener = new GearSelectionListener() {
        @Override public void onSelected(VehicleGear value) {
            gearHeardAt = System.nanoTime();
            text("gear", value == null ? null : value.name());
        }
        @Override public void onFailed(Exception e) { failed("gear", e); }
    };

    private final Runnable periodicRead = new Runnable() {
        @Override public void run() {
            if (stopped) return;
            readOnce();
            main.postDelayed(this, READ_EVERY_MS);
        }
    };

    static String status() { return statusLine; }

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("collector", Context.MODE_PRIVATE);
    }

    /** True once the collector has been started by hand, so a reboot only resumes what someone chose to run. */
    static boolean wasStarted(Context context) { return settings(context).getBoolean(KEY_STARTED, false); }

    static String logText() {
        synchronized (LOG) { return String.join("\n", LOG); }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (started) return START_NOT_STICKY;
        started = true;
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "루플레 수집기", NotificationManager.IMPORTANCE_LOW));
        Notification notification = new Notification.Builder(this, CHANNEL).setContentTitle("루플레 수집기")
                .setContentText("차량 SDK 값을 서버로 보내는 중").setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).build();
        startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);

        if (!("ranchu".equals(Build.HARDWARE) && "crp_avd_arm64".equals(Build.PRODUCT))) {
            log("not_emulator: a real vehicle needs a verified identity, so nothing is sent");
            return START_NOT_STICKY;
        }
        // Without an address (started after a reboot) it goes on with the one used last.
        SharedPreferences settings = settings(this);
        String requested = intent == null ? null : intent.getStringExtra("server");
        server = requested != null ? requested : settings.getString(KEY_SERVER, DEFAULT_SERVER);
        settings.edit().putBoolean(KEY_STARTED, true).putString(KEY_SERVER, server).apply();
        log("server " + server);
        openOutbox();
        network.execute(this::drain);
        startNavi();
        startLocation();
        startVehicle();
        return START_NOT_STICKY;
    }

    /** Picks up what an earlier run could not send. Kept out of backups: it holds places and times. */
    private void openOutbox() {
        File directory = new File(getNoBackupFilesDir(), "outbox");
        if (!directory.isDirectory() && !directory.mkdirs()) {
            log("outbox_unavailable: nothing can be kept, so nothing is sent");
            return;
        }
        String[] names = directory.list();
        if (names != null) {
            for (String name : names) {
                if (name.endsWith(".json")) pending.add(name);
                // A write cut short by the app being killed.
                else if (!new File(directory, name).delete()) log("outbox_leftover " + name);
            }
        }
        outbox = directory;
        if (!pending.isEmpty()) log("outbox_resumed " + pending.size());
        report("");
    }

    private void startNavi() {
        navi = new NaviHelper(getApplicationContext());
        try {
            navi.initialize(() -> {
                main.post(() -> {
                    if (stopped) return;
                    navi.addListener(naviListener);
                    call("bookmarks", () -> navi.getBookmarkInfo());
                    call("recent", () -> navi.getRecentDestinationInfo());
                    refreshZones();
                });
                return Unit.INSTANCE;
            }, e -> { main.post(() -> log("navi_connection_failed " + e.getMessage())); return Unit.INSTANCE; });
        } catch (Exception e) { log("navi_init_failed " + e.getMessage()); }
    }

    private void startLocation() {
        try {
            location = new FusedLocation(getApplicationContext());
            location.initialize();
            location.registerFusedLocationCallback(locationUpdates);
        } catch (Exception e) {
            location = null;
            log("location_unavailable " + e.getMessage());
        }
    }

    private void startVehicle() {
        try {
            vehicle = new Vehicle(getApplicationContext());
            vehicle.initialize();
            odometer = vehicle.getOdometer();
            battery = vehicle.getEvBattery();
            gear = vehicle.getGear();
            fuel = vehicle.getFuel();
            safety = vehicle.getSafety();
            door = vehicle.getDoor();
            hvac = vehicle.getHVAC();
            call("odometer", () -> odometer.registerDistanceDriven(distanceListener));
            call("range", () -> odometer.registerRangeRemainingListener(rangeListener));
            call("soc", () -> battery.registerEvBatteryStateOfCharge(socListener));
            call("gear", () -> gear.registerGearSelection(gearListener));
            main.post(periodicRead);
        } catch (Exception e) { log("vehicle_init_failed " + e.getMessage()); }
    }

    private interface Call<T> { void run(Function1<T, Unit> ok, Function1<Exception, Unit> fail); }
    private interface Value<T> { void accept(T value); }

    private <T> void read(String metric, Call<T> call, Value<T> value) {
        try {
            call.run(result -> { value.accept(result); return Unit.INSTANCE; }, e -> { failed(metric, e); return Unit.INSTANCE; });
        } catch (Exception e) { failed(metric, e); }
    }

    /** Values without a subscription, and those the emulator does not support, which are reported as such. */
    private void readOnce() {
        // On the emulator the gear listener also delivers the current gear when it is registered (2026-11-12 log), but the SDK
        // does not document that. Reading it here keeps the gear known at start on any car and refills a missed change within
        // a minute. It is sent even when unchanged: the server treats a gear not confirmed for three minutes as unknown, so a
        // stopped collector cannot leave a stale "parked" behind (moment.ts gearFreshMin).
        // A shift heard after the read was asked makes the read's answer older than what was already sent: dropping it
        // keeps a "parked" from landing after a "drive" (review 2026-11-12).
        final long gearAskedAt = System.nanoTime();
        this.<VehicleGear>read("gear", (ok, fail) -> gear.getCurrentGearSelectionState(ok, fail), v -> {
            if (gearHeardAt - gearAskedAt > 0) return;
            confirm("gear", v == null ? null : v.name());
        });
        this.<Float>read("cabin_temperature_c", (ok, fail) -> hvac.getHvacTemperatureCurrent(driverSeat, ok, fail),
                v -> number("cabin_temperature_c", v, "C"));
        this.<Boolean>read("door_lock", (ok, fail) -> door.getDoorLockState(allDoors, ok, fail),
                v -> text("door_lock", v == null ? null : (v ? "LOCKED" : "UNLOCKED")));
        this.<Integer>read("fuel_percent", (ok, fail) -> fuel.getFuelPercent(ok, fail), v -> number("fuel_percent", v, "%"));
        this.<OilLevelState>read("engine_oil_level", (ok, fail) -> safety.getEngineOilLevelState(ok, fail),
                v -> text("engine_oil_level", v == null ? null : v.name()));
        this.<Boolean>read("washer_fluid_low", (ok, fail) -> safety.hasLowWasherFluidWarning(ok, fail),
                v -> text("washer_fluid_low", v == null ? null : String.valueOf(v)));
    }

    // ── Payloads ────────────────────────────────────────────────────────

    private static final class Body {
        private final JSONObject json;
        Body(JSONObject json) { this.json = json; }
        Body putOpt(String key, Object value) {
            try { json.putOpt(key, value); } catch (JSONException e) { throw new IllegalArgumentException(e); }
            return this;
        }
        JSONObject build() { return json; }
    }

    private Body base(String kind) {
        try {
            return new Body(new JSONObject().put("eventId", UUID.randomUUID().toString()).put("kind", kind)
                    .put("dataOrigin", ORIGIN)
                    // The contract allows at most milliseconds; Instant.now() can carry microseconds.
                    .put("deviceReceivedAt", Instant.now().truncatedTo(ChronoUnit.MILLIS).toString()));
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private Body intent(String event) { return base("destination_intent").putOpt("event", event); }

    private static JSONObject place(String name, String address, double latitude, double longitude,
            String poiId, String poiSubId, String poiProvider) throws JSONException {
        return new JSONObject().put("name", name == null ? "" : name).put("address", address == null ? "" : address)
                .put("latitude", latitude).put("longitude", longitude).put("poiId", poiId == null ? "" : poiId)
                .put("poiSubId", poiSubId == null ? JSONObject.NULL : poiSubId).put("poiProvider", poiProvider == null ? "" : poiProvider);
    }

    private void sendBookmarks(List<BookmarkInfo> values) {
        try {
            JSONArray items = new JSONArray();
            for (BookmarkInfo v : values) {
                items.put(place(v.getName(), v.getAddress(), v.getLatitude(), v.getLongitude(), v.getPoiId(), v.getPoiSubId(), v.getPoiProvider())
                        .put("category", String.valueOf(v.getCategory())));
            }
            send(base("bookmark_list").putOpt("firstSinceAppStart", !bookmarksSent).putOpt("outcome", "received").putOpt("items", items).build());
            bookmarksSent = true;
            refreshZones();
        } catch (JSONException e) { log("bookmark_payload_failed " + e.getMessage()); }
    }

    private void sendRecent(List<RecentDestinationInfo> values) {
        try {
            JSONArray items = new JSONArray();
            for (RecentDestinationInfo v : values) {
                items.put(place(v.getName(), v.getAddress(), v.getLatitude(), v.getLongitude(), v.getPoiId(), v.getPoiSubId(), v.getPoiProvider()));
            }
            send(base("recent_destination_list").putOpt("firstSinceAppStart", !recentSent).putOpt("outcome", "received").putOpt("items", items).build());
            recentSent = true;
            refreshZones();
        } catch (JSONException e) { log("recent_payload_failed " + e.getMessage()); }
    }

    /** Odometer values repeat about every 4 seconds; only a change is worth sending. */
    private boolean changed(String metric, String value) {
        synchronized (lastSent) {
            if (value.equals(lastSent.get(metric))) return false;
            lastSent.put(metric, value);
            return true;
        }
    }

    private void number(String metric, Number value, String unit) {
        if (value == null || !changed(metric, value.toString())) return;
        send(base("vehicle_state").putOpt("metric", metric).putOpt("outcome", "received")
                .putOpt("valueNumber", value.doubleValue()).putOpt("unit", unit).build());
    }

    private void text(String metric, String value) {
        if (value == null || !changed(metric, value)) return;
        send(base("vehicle_state").putOpt("metric", metric).putOpt("outcome", "received").putOpt("valueText", value).build());
    }

    /** Sends the value even when unchanged, so the server can tell the reading still holds. */
    private void confirm(String metric, String value) {
        if (value == null) return;
        synchronized (lastSent) { lastSent.put(metric, value); }
        send(base("vehicle_state").putOpt("metric", metric).putOpt("outcome", "received").putOpt("valueText", value).build());
    }

    private void failed(String metric, Exception e) {
        String message = String.valueOf(e.getMessage());
        // The same "not supported" arrives in two shapes depending on the call (2026-11-02 measurement).
        boolean unsupported = message.contains("NOT_SUPPORTED") || message.contains("not supported");
        if (!changed(metric, "failed:" + unsupported)) return;
        send(base("vehicle_state").putOpt("metric", metric).putOpt("outcome", unsupported ? "unsupported" : "fetch_failed")
                .putOpt("errorDetail", message.length() > 900 ? message.substring(0, 900) : message).build());
    }

    // ── Zones ───────────────────────────────────────────────────────────

    private void watch(String geofenceId, double latitude, double longitude, float radius) {
        if (location == null || !watchedZones.add(geofenceId)) return;
        ProximityAlertRequest request = new ProximityAlertRequest(latitude, longitude, radius,
                EnumSet.of(ProximityTransition.ENTER, ProximityTransition.EXIT));
        call("zone", () -> location.addProximityAlert(request, new ProximityAlertListener() {
            @Override public void onRegistered(String alertId) { main.post(() -> log("zone_registered " + alertId)); }
            @Override public void onTransition(ProximityAlertEvent value) {
                main.post(() -> {
                    Body body = base("geofence_transition").putOpt("geofenceId", geofenceId)
                            .putOpt("alertId", value.getAlertId()).putOpt("transition", String.valueOf(value.getTransition()));
                    // The alert has no time of its own; the last location fix is the closest measured time.
                    if (lastFixMillis != null) body.putOpt("observedAt", Instant.ofEpochMilli(lastFixMillis).toString());
                    send(body.build());
                });
            }
            @Override public void onError(Exception e) { main.post(() -> log("zone_error " + e.getMessage())); }
        }));
    }

    /** Asks the sender to read the zones once it has sent everything queued before this. */
    private void refreshZones() {
        if (stopped) return;
        synchronized (wake) {
            zonesWanted = true;
            wake.notifyAll();
        }
    }

    /** On the network thread. */
    private void fetchZones() {
        try {
            JSONObject list = exchange("GET", "/api/v1/context/geofences?dataOrigin=" + ORIGIN, null);
            JSONArray zones = list.getJSONArray("geofences");
            main.post(() -> {
                for (int i = 0; i < zones.length(); i++) {
                    JSONObject zone = zones.optJSONObject(i);
                    watch(zone.optString("geofenceId"), zone.optDouble("latitude"), zone.optDouble("longitude"), (float) zone.optDouble("radiusM"));
                }
                log("zones " + watchedZones.size());
            });
        } catch (Exception e) { main.post(() -> log("zones_failed " + e.getMessage())); }
    }

    // ── Sending ─────────────────────────────────────────────────────────

    /**
     * Writes the event to the car's storage first, then lets the sender take it. What the car saw must survive a lost
     * connection and a killed app: the file stays until the server answers, and is sent again with the same key.
     */
    private void send(JSONObject body) {
        if (stopped || outbox == null) return;
        try {
            String name;
            synchronized (wake) { name = String.format(Locale.ROOT, "%013d-%06d.json", System.currentTimeMillis(), sequence++ % 1_000_000); }
            File partial = new File(outbox, name + ".tmp");
            try (FileOutputStream out = new FileOutputStream(partial)) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            // A half-written file never carries the final name, so the sender cannot pick it up.
            if (!partial.renameTo(new File(outbox, name))) throw new IOException("rename failed");
            pending.add(name);
            while (pending.size() > OUTBOX_LIMIT) {
                String oldest = pending.pollFirst();
                if (oldest != null && new File(outbox, oldest).delete()) main.post(() -> { droppedCount++; log("outbox_full dropped " + oldest); });
            }
        } catch (IOException e) {
            main.post(() -> { droppedCount++; log("not_saved " + body.optString("kind") + " " + e.getMessage()); report(""); });
            return;
        }
        synchronized (wake) { wake.notifyAll(); }
    }

    /** One at a time and in order, oldest first. Runs for the life of the service on the network thread. */
    private void drain() {
        int failures = 0;
        while (!stopped) {
            String name;
            synchronized (wake) {
                while (pending.isEmpty() && !zonesWanted) {
                    try { wake.wait(); } catch (InterruptedException stop) { return; }
                }
                name = pending.isEmpty() ? null : pending.first();
            }
            if (name == null) {
                // Zones are read only once everything before them was sent, so they include the places just sent.
                zonesWanted = false;
                fetchZones();
                continue;
            }
            File file = new File(outbox, name);
            JSONObject body;
            try {
                body = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            } catch (IOException | JSONException e) {
                // A file that cannot be read back will not get better; holding on to it would block everything after it.
                done(name, file);
                main.post(() -> { droppedCount++; log("unreadable " + name + " " + e.getMessage()); report(""); });
                continue;
            }
            String kind = body.optString("kind");
            try {
                exchange("POST", "/api/v1/context/evidence", body);
                done(name, file);
                failures = 0;
                main.post(() -> { sentCount++; report(kind); });
            } catch (Rejected e) {
                done(name, file);
                main.post(() -> { droppedCount++; log("dropped " + kind + " " + e.getMessage()); report(""); });
            } catch (Exception e) {
                // The server is away: wait longer each time, so a long outage is not a busy loop. The file stays.
                long wait = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)];
                failures++;
                main.post(() -> { log("waiting " + wait / 1000 + "s " + e); report(""); });
                try { Thread.sleep(wait); } catch (InterruptedException stop) { return; }
            }
        }
    }

    private void done(String name, File file) {
        if (!file.delete()) main.post(() -> log("outbox_delete_failed " + name));
        pending.remove(name);
    }

    /** The server will never take this request as it is; sending it again changes nothing. */
    private static final class Rejected extends Exception {
        Rejected(String message) { super(message); }
    }

    private JSONObject exchange(String method, String path, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(server + path).openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(10_000);
            connection.setRequestProperty("accept", "application/json");
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("content-type", "application/json");
                try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            }
            int code = connection.getResponseCode();
            // Only "this content is wrong" is final. A missing sign-in, a wrong address or a busy server can be put right
            // without touching the record, so those wait and try again instead of throwing the record away.
            if (code == 400 || code == 409 || code == 413 || code == 422) throw new Rejected("http " + code);
            if (code >= 400) throw new IllegalStateException("server " + code);
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[4096];
                for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) bytes.write(buffer, 0, n);
            }
            return new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
        } finally { connection.disconnect(); }
    }

    // ── Screen and shutdown ─────────────────────────────────────────────

    private interface Action { void run(); }

    private void call(String name, Action action) {
        try { action.run(); } catch (Exception e) { log(name + "_failed " + e.getMessage()); }
    }

    private void report(String kind) {
        statusLine = "보냄 " + sentCount + " · 보낼 것 " + pending.size() + " · 버림 " + droppedCount + " · 감시 구역 " + watchedZones.size();
        if (!kind.isEmpty()) log("sent " + kind);
    }

    private void log(String line) {
        Log.i(TAG, line);
        synchronized (LOG) {
            LOG.addLast(line);
            while (LOG.size() > LOG_LINES) LOG.removeFirst();
        }
    }

    @Override public void onDestroy() {
        stopped = true;
        main.removeCallbacksAndMessages(null);
        network.shutdownNow();
        if (navi != null) call("navi_release", () -> navi.release());
        if (location != null) {
            call("location_unregister", () -> location.unregisterFusedLocationCallback(locationUpdates));
            call("location_release", () -> location.release());
        }
        if (odometer != null) {
            call("odometer_unregister", () -> odometer.unregisterDistanceDriven(distanceListener));
            call("range_unregister", () -> odometer.unregisterRangeRemainingListener(rangeListener));
        }
        if (battery != null) call("soc_unregister", () -> battery.unregisterEvBatteryStateOfCharge(socListener));
        if (gear != null) call("gear_unregister", () -> gear.unregisterGearSelection(gearListener));
        if (vehicle != null) call("vehicle_release", () -> vehicle.release());
        super.onDestroy();
    }
}
