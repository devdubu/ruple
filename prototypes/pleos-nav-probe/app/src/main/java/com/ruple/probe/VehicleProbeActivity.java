package com.ruple.probe;

import android.app.Activity;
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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import ai.pleos.playground.vehicle.Vehicle;
import ai.pleos.playground.vehicle.api.Brake;
import ai.pleos.playground.vehicle.api.Door;
import ai.pleos.playground.vehicle.api.HVAC;
import ai.pleos.playground.vehicle.api.Window;
import ai.pleos.playground.vehicle.api.model.area.DoorArea;
import ai.pleos.playground.vehicle.api.model.area.SeatArea;
import ai.pleos.playground.vehicle.api.model.area.WindowArea;
import ai.pleos.playground.vehicle.constant.area.DoorValue;
import ai.pleos.playground.vehicle.constant.area.SeatValue;
import ai.pleos.playground.vehicle.constant.area.WindowValue;
import ai.pleos.playground.vehicle.listener.DoorLockStateListener;
import ai.pleos.playground.vehicle.api.EvBattery;
import ai.pleos.playground.vehicle.api.Fuel;
import ai.pleos.playground.vehicle.api.Gear;
import ai.pleos.playground.vehicle.api.Odometer;
import ai.pleos.playground.vehicle.api.Safety;
import ai.pleos.playground.vehicle.api.model.capability.CapabilityConfig;
import ai.pleos.playground.vehicle.api.model.telltale.TelltaleData;
import ai.pleos.playground.vehicle.api.model.telltale.Telltales;
import ai.pleos.playground.vehicle.constant.control.OilLevelState;
import ai.pleos.playground.vehicle.constant.control.VehicleGear;
import ai.pleos.playground.vehicle.listener.BrakePedalStatusListener;
import ai.pleos.playground.vehicle.listener.DistanceDrivenListener;
import ai.pleos.playground.vehicle.listener.EvBatteryStateOfChargeListener;
import ai.pleos.playground.vehicle.listener.FuelPercentListener;
import ai.pleos.playground.vehicle.listener.GearSelectionListener;
import ai.pleos.playground.vehicle.listener.LowWasherFluidWaringListener;
import ai.pleos.playground.vehicle.listener.OilLevelStateListener;
import ai.pleos.playground.vehicle.listener.RangeRemainingListener;
import kotlin.Unit;
import kotlin.jvm.functions.Function1;
import kotlin.jvm.functions.Function2;

import org.json.JSONArray;

/**
 * Reads vehicle state through the public Vehicle SDK and records what the SDK delivers.
 * Values come from the emulator's Virtual Console; this activity never writes vehicle state.
 */
public final class VehicleProbeActivity extends Activity {
    private static final long READ_TIMEOUT_MS = 10_000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String session = UUID.randomUUID().toString();
    private final Map<String, String> latest = new LinkedHashMap<>();
    private Vehicle vehicle;
    private Odometer odometer;
    private EvBattery battery;
    private Fuel fuel;
    private Gear gear;
    private Brake brake;
    private Safety safety;
    private Door door;
    private Window window;
    private HVAC hvac;
    // The emulator reports door lock and HVAC power only for these combined areas.
    private final DoorArea driverDoor = new DoorArea(DoorValue.ROW_1_LEFT, DoorValue.ROW_1_RIGHT,
            DoorValue.ROW_2_LEFT, DoorValue.ROW_2_RIGHT);
    private final WindowArea driverWindow = new WindowArea(WindowValue.ROW_1_LEFT);
    private final SeatArea driverSeat = new SeatArea(SeatValue.ROW_1_LEFT);
    private final SeatArea allSeats = new SeatArea(SeatValue.ROW_1_LEFT, SeatValue.ROW_1_RIGHT,
            SeatValue.ROW_2_LEFT, SeatValue.ROW_2_CENTER, SeatValue.ROW_2_RIGHT);
    private File eventFile;
    private TextView summary;
    private TextView output;
    private boolean destroyed;
    private boolean released;
    private int cycle;

    private final DistanceDrivenListener distanceListener = new DistanceDrivenListener() {
        @Override public void onDistanceDrivenUpdated(Float value) { changed("distance_driven", value); }
        @Override public void onFailed(Exception e) { listenerFailed("distance_driven", e); }
    };
    private final RangeRemainingListener rangeListener = new RangeRemainingListener() {
        @Override public void onRangeRemainingChanged(Float value) { changed("range_remaining", value); }
        @Override public void onFailed(Exception e) { listenerFailed("range_remaining", e); }
    };
    private final EvBatteryStateOfChargeListener socListener = new EvBatteryStateOfChargeListener() {
        @Override public void onEvBatteryStateOfChargeUpdated(Integer value) { changed("ev_battery_soc", value); }
        @Override public void onFailed(Exception e) { listenerFailed("ev_battery_soc", e); }
    };
    private final FuelPercentListener fuelListener = new FuelPercentListener() {
        @Override public void onFuelPercentUpdated(Integer value) { changed("fuel_percent", value); }
        @Override public void onFailed(Exception e) { listenerFailed("fuel_percent", e); }
    };
    private final GearSelectionListener gearListener = new GearSelectionListener() {
        @Override public void onSelected(VehicleGear value) { changed("gear", value); }
        @Override public void onFailed(Exception e) { listenerFailed("gear", e); }
    };
    private final BrakePedalStatusListener brakeListener = new BrakePedalStatusListener() {
        @Override public void onBrakePedalStatusUpdated(Boolean value) { changed("brake_pedal", value); }
        @Override public void onFailed(Exception e) { listenerFailed("brake_pedal", e); }
    };

    private final OilLevelStateListener oilListener = new OilLevelStateListener() {
        @Override public void onOilLevelUpdated(OilLevelState value) { changed("engine_oil_level", value); }
        @Override public void onFailed(Exception e) { listenerFailed("engine_oil_level", e); }
    };
    private final LowWasherFluidWaringListener washerListener = new LowWasherFluidWaringListener() {
        @Override public void onLowWasherFluidWaringUpdated(Boolean value) { changed("washer_fluid_low", value); }
        @Override public void onFailed(Exception e) { listenerFailed("washer_fluid_low", e); }
    };

    private final DoorLockStateListener doorListener = new DoorLockStateListener() {
        @Override public void onDoorLockStateUpdated(Boolean value) { changed("door_lock_driver", value); }
        @Override public void onFailed(Exception e) { listenerFailed("door_lock_driver", e); }
    };

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(24, 12, 24, 12);
        TextView title = new TextView(this);
        title.setText("루플레 · Pleos Vehicle SDK 실측\n값은 Virtual Console에서 바꿉니다 · 이 화면은 차량을 제어하지 않음");
        title.setTextSize(20);
        layout.addView(title);
        summary = new TextView(this);
        summary.setTextSize(18);
        layout.addView(summary);
        LinearLayout buttons = new LinearLayout(this);
        Button reread = new Button(this);
        reread.setText("현재 값 다시 읽기");
        reread.setOnClickListener(v -> readAll());
        buttons.addView(reread);
        Button finish = new Button(this);
        finish.setText("관찰 종료·SDK 해제");
        finish.setOnClickListener(v -> finishObservation());
        buttons.addView(finish);
        layout.addView(buttons);
        ScrollView scroll = new ScrollView(this);
        output = new TextView(this);
        output.setTextIsSelectable(true);
        output.setTextSize(13);
        scroll.addView(output);
        layout.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);

        eventFile = new File(getNoBackupFilesDir(), "vehprobe-" + session + ".jsonl");
        try (FileOutputStream pointer = new FileOutputStream(
                new File(getNoBackupFilesDir(), "latest-vehicle-session.txt"))) {
            pointer.write(eventFile.getName().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IllegalStateException("Cannot create vehicle probe log", e);
        }
        event("app_started", details("sdk", BuildConfig.VEHICLE_SDK_VERSION,
                "app_version", BuildConfig.VERSION_NAME, "android_api", Build.VERSION.SDK_INT,
                "fingerprint", Build.FINGERPRINT, "model", Build.MODEL,
                "read_timeout_ms", READ_TIMEOUT_MS));
        try {
            vehicle = new Vehicle(getApplicationContext());
            vehicle.initialize();
            odometer = vehicle.getOdometer();
            battery = vehicle.getEvBattery();
            fuel = vehicle.getFuel();
            gear = vehicle.getGear();
            brake = vehicle.getBrake();
            safety = vehicle.getSafety();
            door = vehicle.getDoor();
            window = vehicle.getWindow();
            hvac = vehicle.getHVAC();
            event("sdk_initialize_returned", details());
        } catch (Exception e) {
            event("initialization_exception", error(e));
            return;
        }
        checkCapabilities();
        readAll();
        registerListeners();
    }

    private void checkCapabilities() {
        capability("distance_driven", (ok, fail) -> odometer.checkCurrentDistanceDrivenCapabilities(ok, fail));
        capability("ev_battery_soc", (ok, fail) -> battery.checkEvBatteryStateOfChargeCapabilities(ok, fail));
        capability("fuel_percent", (ok, fail) -> fuel.checkFuelPercentCapabilities(ok, fail));
        capability("brake_pedal", (ok, fail) -> brake.checkBrakePedalStatusCapabilities(ok, fail));
        capability("washer_fluid_low", (ok, fail) -> safety.checkLowWasherFluidWarningStateCapabilities(ok, fail));
        try {
            Function2<CapabilityConfig, java.util.List<? extends OilLevelState>, Unit> ok = (config, states) -> {
                JSONArray supported = new JSONArray();
                if (states != null) for (OilLevelState state : states) supported.put(state.name());
                main.post(() -> event("capability_received", details("target", "engine_oil_level",
                        "access_type", config == null ? null : String.valueOf(config.getAccessType()),
                        "supported_values", supported)));
                return Unit.INSTANCE;
            };
            safety.checkEngineOilLevelStateCapabilities(ok, e -> {
                main.post(() -> event("capability_failed", failure("engine_oil_level", e)));
                return Unit.INSTANCE;
            });
        } catch (Exception e) {
            event("capability_exception", failure("engine_oil_level", e));
        }
        areaCapability("door_lock_driver", (ok, fail) -> door.checkDoorLockCapabilities(ok, fail));
        try {
            window.checkWindowPositionCapabilities((config, bounds) -> {
                JSONObject map = new JSONObject();
                if (bounds != null) for (java.util.Map.Entry<WindowArea, ?> entry : bounds.entrySet())
                    try { map.put(areaName(entry.getKey()), String.valueOf(entry.getValue())); }
                    catch (JSONException ignored) { }
                main.post(() -> event("capability_received", details("target", "window_position_driver",
                        "access_type", config == null ? null : String.valueOf(config.getAccessType()),
                        "supported_values", map)));
                return Unit.INSTANCE;
            }, e -> {
                main.post(() -> event("capability_failed", failure("window_position_driver", e)));
                return Unit.INSTANCE;
            });
        } catch (Exception e) {
            event("capability_exception", failure("window_position_driver", e));
        }
        areaCapability("hvac_power_driver", (ok, fail) -> hvac.checkHvacPowerCapabilities(ok, fail));
        areaCapability("hvac_temperature_current_driver",
                (ok, fail) -> hvac.checkHvacTemperatureCurrentCapabilities(ok, fail));
        // Gear, range remaining, and telltale reads expose no public capability check in Vehicle 2.3.2.
    }

    private void readAll() {
        if (vehicle == null || released || destroyed) return;
        cycle++;
        event("read_cycle_started", details());
        this.<Float>read("distance_driven", (ok, fail) -> odometer.getCurrentDistanceDriven(ok, fail));
        this.<Float>read("range_remaining", (ok, fail) -> odometer.getRangeRemainingDistance(ok, fail));
        this.<Integer>read("ev_battery_soc", (ok, fail) -> battery.getEvBatteryStateOfCharge(ok, fail));
        this.<Integer>read("fuel_percent", (ok, fail) -> fuel.getFuelPercent(ok, fail));
        this.<VehicleGear>read("gear", (ok, fail) -> gear.getCurrentGearSelectionState(ok, fail));
        this.<Boolean>read("brake_pedal", (ok, fail) -> brake.getCurrentBrakePedalStatus(ok, fail));
        this.<OilLevelState>read("engine_oil_level", (ok, fail) -> safety.getEngineOilLevelState(ok, fail));
        this.<Boolean>read("washer_fluid_low", (ok, fail) -> safety.hasLowWasherFluidWarning(ok, fail));
        this.<Telltales>read("telltales", (ok, fail) -> safety.getTelltalesInfo(ok, fail));
        this.<Boolean>read("door_lock_driver", (ok, fail) -> door.getDoorLockState(driverDoor, ok, fail));
        this.<Integer>read("window_position_driver", (ok, fail) -> window.getCurrentWindowPosition(driverWindow, ok, fail));
        this.<Boolean>read("hvac_power_driver", (ok, fail) -> hvac.getHvacPowerState(allSeats, ok, fail));
        this.<Float>read("hvac_temperature_current_driver", (ok, fail) -> hvac.getHvacTemperatureCurrent(driverSeat, ok, fail));
    }

    private void registerListeners() {
        register("distance_driven", () -> odometer.registerDistanceDriven(distanceListener));
        register("range_remaining", () -> odometer.registerRangeRemainingListener(rangeListener));
        register("ev_battery_soc", () -> battery.registerEvBatteryStateOfCharge(socListener));
        register("fuel_percent", () -> fuel.registerFuelPercent(fuelListener));
        register("gear", () -> gear.registerGearSelection(gearListener));
        register("brake_pedal", () -> brake.registerBrakePedalStatus(brakeListener));
        register("engine_oil_level", () -> safety.registerEngineOilLevelState(oilListener));
        register("washer_fluid_low", () -> safety.registerLowWasherFluidWaringState(washerListener));
        register("door_lock_driver", () -> door.registerDoorLockState(driverDoor, doorListener));
        // registerTelltales requires PRIVATE_CAR_SAFETY, which a normal app does not hold.
    }

    private interface Call<T> {
        void run(Function1<T, Unit> onComplete, Function1<Exception, Unit> onFailed);
    }

    private interface Action { void run(); }

    private void capability(String target, Call<CapabilityConfig> call) {
        try {
            call.run(config -> {
                main.post(() -> event("capability_received", details("target", target,
                        "access_type", config == null ? null : String.valueOf(config.getAccessType()))));
                return Unit.INSTANCE;
            }, e -> {
                main.post(() -> event("capability_failed", failure(target, e)));
                return Unit.INSTANCE;
            });
        } catch (Exception e) {
            event("capability_exception", failure(target, e));
        }
    }

    private interface AreaCall {
        void run(Function2<CapabilityConfig, java.util.List<?>, Unit> onComplete,
                Function1<Exception, Unit> onFailed);
    }

    /** Records which areas the vehicle reports for an area-scoped property. */
    private void areaCapability(String target, AreaCall call) {
        try {
            call.run((config, areas) -> {
                JSONArray supported = new JSONArray();
                if (areas != null) for (Object area : areas) supported.put(areaName(area));
                main.post(() -> event("capability_received", details("target", target,
                        "access_type", config == null ? null : String.valueOf(config.getAccessType()),
                        "supported_values", supported)));
                return Unit.INSTANCE;
            }, e -> {
                main.post(() -> event("capability_failed", failure(target, e)));
                return Unit.INSTANCE;
            });
        } catch (Exception e) {
            event("capability_exception", failure(target, e));
        }
    }

    private static String areaName(Object area) {
        Object[] values = area instanceof DoorArea ? ((DoorArea) area).getValues()
                : area instanceof SeatArea ? ((SeatArea) area).getValues()
                : area instanceof WindowArea ? ((WindowArea) area).getValues() : null;
        return values == null ? String.valueOf(area) : java.util.Arrays.toString(values);
    }

    private <T> void read(String target, Call<T> call) {
        int requestedCycle = cycle;
        boolean[] answered = {false};
        event("read_requested", details("target", target));
        main.postDelayed(() -> {
            if (!answered[0] && !destroyed) event("read_not_observed", details("target", target,
                    "requested_cycle", requestedCycle, "timeout_ms", READ_TIMEOUT_MS));
        }, READ_TIMEOUT_MS);
        try {
            call.run(value -> {
                main.post(() -> {
                    answered[0] = true;
                    event("value_read", with(valueDetails(target, value), "requested_cycle", requestedCycle));
                });
                return Unit.INSTANCE;
            }, e -> {
                main.post(() -> {
                    answered[0] = true;
                    event("read_failed", with(failure(target, e), "requested_cycle", requestedCycle));
                });
                return Unit.INSTANCE;
            });
        } catch (Exception e) {
            answered[0] = true;
            event("read_exception", failure(target, e));
        }
    }

    private void register(String target, Action action) {
        try {
            action.run();
            event("listener_registered", details("target", target));
        } catch (Exception e) {
            event("listener_registration_failed", failure(target, e));
        }
    }

    private void changed(String target, Object value) {
        main.post(() -> event("value_changed", valueDetails(target, value)));
    }

    private void listenerFailed(String target, Exception e) {
        main.post(() -> event("listener_failed", failure(target, e)));
    }

    private void finishObservation() {
        if (released) return;
        event("vehicle_observation_finished", details());
        release();
    }

    private void release() {
        if (released || vehicle == null) return;
        released = true;
        try {
            odometer.unregisterDistanceDriven(distanceListener);
            odometer.unregisterRangeRemainingListener(rangeListener);
            battery.unregisterEvBatteryStateOfCharge(socListener);
            fuel.unregisterFuelPercent(fuelListener);
            gear.unregisterGearSelection(gearListener);
            brake.unregisterBrakePedalStatus(brakeListener);
            safety.unregisterEngineOilLevelState(oilListener);
            safety.unregisterLowWasherFluidWaringState(washerListener);
            door.unregisterDoorLockState(driverDoor, doorListener);
            vehicle.release();
            event("sdk_released", details());
        } catch (Exception e) {
            event("release_failed", error(e));
        }
    }

    private JSONObject valueDetails(String target, Object value) {
        String type = value == null ? null : value.getClass().getSimpleName();
        Object recorded = value instanceof Enum ? ((Enum<?>) value).name()
                : value instanceof Telltales ? telltales((Telltales) value) : value;
        latest.put(target, value == null ? "null" : String.valueOf(recorded));
        return details("target", target, "value", recorded, "value_type", type,
                "is_null", value == null);
    }

    private static JSONObject telltales(Telltales value) {
        JSONArray all = new JSONArray();
        int active = 0;
        for (TelltaleData item : value.getTelltales()) {
            if (!"OFF".equals(String.valueOf(item.getState()))) active++;
            all.put(details("type", String.valueOf(item.getType()), "state", String.valueOf(item.getState()),
                    "color", item.getColor(), "priority", item.getPriority(),
                    "warningCount", item.getWarningCount()));
        }
        return details("count", all.length(), "not_off_count", active, "items", all);
    }

    private JSONObject failure(String target, Exception e) {
        // VehicleException and ErrorCode are obfuscated in the published AAR, so the
        // code name is only observable through the exception message.
        return details("target", target, "error_class", e.getClass().getName(),
                "message", e.getMessage());
    }

    /** Operator commands from the emulator collector: {@code --es command reread|finish}. */
    @Override protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        String command = intent.getStringExtra("command");
        event("operator_command", details("command", command));
        if ("reread".equals(command)) readAll();
        else if ("finish".equals(command)) finishObservation();
    }

    private void event(String type, JSONObject data) {
        if (eventFile == null) return;
        try {
            data.put("event", type).put("session_id", session).put("cycle", cycle)
                    .put("source", "pleos_vehicle_sdk").put("observed_at", Instant.now().toString())
                    .put("elapsed_ms", SystemClock.elapsedRealtime());
            try (FileOutputStream file = new FileOutputStream(eventFile, true)) {
                file.write((data + "\n").getBytes(StandardCharsets.UTF_8));
            }
            StringBuilder text = new StringBuilder(released ? "SDK 해제됨" : "관찰 중");
            for (Map.Entry<String, String> entry : latest.entrySet())
                text.append(" · ").append(entry.getKey()).append('=').append(entry.getValue());
            summary.setText(text);
            output.append(data.toString(2) + "\n\n");
            Log.i("RupleVehicleProbe", type);
        } catch (Exception e) {
            output.append("기록 실패: " + e.getClass().getName() + "\n");
            Log.e("RupleVehicleProbe", "Cannot persist observation", e);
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
        if (!released && vehicle != null) event("activity_destroyed_before_finish", details());
        release();
        destroyed = true;
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
