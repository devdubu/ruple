package com.ruple.probe;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Starts the collector service and shows what it is doing. Collection goes on after this screen is gone. */
public final class CollectorActivity extends Activity {
    private static final long REFRESH_MS = 1_000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextView status;
    private TextView output;

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            status.setText(CollectorService.status());
            output.setText(CollectorService.logText());
            main.postDelayed(this, REFRESH_MS);
        }
    };

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(24, 12, 24, 12);
        TextView title = new TextView(this);
        title.setText("루플레 · 차량 수집기\nSDK가 준 값을 서버로 보냅니다 · 에뮬레이터 전용 · 차량 제어 없음");
        title.setTextSize(20);
        layout.addView(title);
        status = new TextView(this);
        status.setTextSize(18);
        layout.addView(status);
        ScrollView scroll = new ScrollView(this);
        output = new TextView(this);
        output.setTextSize(13);
        output.setTextIsSelectable(true);
        scroll.addView(output);
        layout.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);

        Intent service = new Intent(this, CollectorService.class);
        String server = getIntent().getStringExtra("server");
        if (server != null) service.putExtra("server", server);
        startForegroundService(service);
    }

    @Override protected void onResume() { super.onResume(); main.post(refresh); }
    @Override protected void onPause() { main.removeCallbacks(refresh); super.onPause(); }
}
