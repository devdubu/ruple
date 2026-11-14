package com.ruple.probe;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** Resumes collection after the device restarts, so a drive right after power-on is not missed. */
public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        if (!CollectorService.wasStarted(context)) return;
        try {
            context.startForegroundService(new Intent(context, CollectorService.class));
        } catch (RuntimeException e) {
            // The system may refuse a background start; collection then waits for the screen to be opened.
            Log.w("RupleCollector", "boot_start_refused " + e.getMessage());
        }
    }
}
