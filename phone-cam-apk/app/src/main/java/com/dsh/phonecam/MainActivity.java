package com.dsh.phonecam;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Surface;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity implements SensorEventListener {
    private static final String BASE_URL = "https://3d-sound-studio.pages.dev/clay/app/";
    private WebView webView;
    private SensorManager sensorManager;
    private Sensor rotationSensor;
    private Sensor linearSensor;
    private Sensor accelerometer;
    private long lastMotionAt = 0;
    private final float[] gravity = new float[3];
    private final float[] rotMatrix = new float[9];
    private final float[] remapped = new float[9];
    private final float[] orient = new float[3];
    private final float[] quat = new float[4];
    private boolean sensorsActive = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUi();

        sensorManager = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensorManager != null) {
            rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            linearSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION);
            accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        }

        webView = new WebView(this);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        request.deny();
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, 42);
                    }
                });
            }
        });
        webView.addJavascriptInterface(new SensorBridge(), "AndroidSensors");
        setContentView(webView);
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 42);
        }

        loadFromIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        loadFromIntent(intent);
    }

    // QR-Link (?pair=CODE) direkt ohne Eingabefeld öffnen
    private void loadFromIntent(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data != null && data.getQueryParameter("pair") != null) {
            webView.loadUrl(BASE_URL + "?pair=" + Uri.encode(data.getQueryParameter("pair")));
        } else {
            // Manual launch: the camera HUD, not the studio app. The HUD shows its
            // own pairing card so a code can be entered without a QR scan.
            webView.loadUrl(BASE_URL + "?camera=1");
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    public class SensorBridge {
        @JavascriptInterface
        public void start() {
            runOnUiThread(() -> {
                if (sensorsActive || sensorManager == null) return;
                sensorsActive = true;
                if (rotationSensor != null) sensorManager.registerListener(
                    MainActivity.this, rotationSensor, SensorManager.SENSOR_DELAY_GAME
                );
                // Native linear acceleration feeds the step detector (Walk) while
                // ARCore is unavailable. Without this, walking would need the browser.
                Sensor motion = linearSensor != null ? linearSensor : accelerometer;
                if (motion != null) sensorManager.registerListener(
                    MainActivity.this, motion, SensorManager.SENSOR_DELAY_GAME
                );
            });
        }
        @JavascriptInterface
        public void stop() {
            runOnUiThread(() -> {
                if (!sensorsActive || sensorManager == null) return;
                sensorsActive = false;
                sensorManager.unregisterListener(MainActivity.this);
            });
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (webView == null) return;
        int type = event.sensor.getType();

        if (type == Sensor.TYPE_ROTATION_VECTOR) {
            // 1) Rohes Quaternion [w, x, y, z] -> kein Gimbal-Lock, kein Drift
            SensorManager.getQuaternionFromVector(quat, event.values);
            final float qx = quat[1], qy = quat[2], qz = quat[3], qw = quat[0];

            // 2) Display-Rotation korrigiert (fixt das Spiegelverkehrte im Querformat!)
            SensorManager.getRotationMatrixFromVector(rotMatrix, event.values);
            int rot = getWindowManager().getDefaultDisplay().getRotation();
            int ax = SensorManager.AXIS_X, ay = SensorManager.AXIS_Y;
            if (rot == Surface.ROTATION_90)  { ax = SensorManager.AXIS_Y;       ay = SensorManager.AXIS_MINUS_X; }
            if (rot == Surface.ROTATION_270) { ax = SensorManager.AXIS_MINUS_Y; ay = SensorManager.AXIS_X;       }
            if (rot == Surface.ROTATION_180) { ax = SensorManager.AXIS_MINUS_X; ay = SensorManager.AXIS_MINUS_Y; }
            SensorManager.remapCoordinateSystem(rotMatrix, ax, ay, remapped);
            SensorManager.getOrientation(remapped, orient);

            final float alpha = (float) -Math.toDegrees(orient[0]);
            final float beta  = (float) -Math.toDegrees(orient[1]);
            final float gamma = (float)  Math.toDegrees(orient[2]);

            webView.post(() -> webView.evaluateJavascript(
                "if(window.__nativeRotationVector)window.__nativeRotationVector("
                    + qx + "," + qy + "," + qz + "," + qw + ");"
                + "else if(window.__nativeOrientation)window.__nativeOrientation("
                    + alpha + "," + beta + "," + gamma + ");",
                null
            ));
            return;
        }

        if (type != Sensor.TYPE_LINEAR_ACCELERATION && type != Sensor.TYPE_ACCELEROMETER) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastMotionAt < 30) return;
        lastMotionAt = now;

        float mx, my, mz;
        if (type == Sensor.TYPE_LINEAR_ACCELERATION) {
            mx = event.values[0];
            my = event.values[1];
            mz = event.values[2];
        } else {
            // Fallback: remove gravity with a low-pass filter.
            for (int i = 0; i < 3; i++) gravity[i] = gravity[i] * 0.9f + event.values[i] * 0.1f;
            mx = event.values[0] - gravity[0];
            my = event.values[1] - gravity[1];
            mz = event.values[2] - gravity[2];
        }
        if (Math.abs(mx) < 0.03f && Math.abs(my) < 0.03f && Math.abs(mz) < 0.03f) return;
        final float ax = mx, ay = my, az = mz;
        webView.post(() -> webView.evaluateJavascript(
            "window.__nativeMotion&&window.__nativeMotion(" + ax + "," + ay + "," + az + ");",
            null
        ));
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}
    @Override protected void onPause() {
        super.onPause();
        if (sensorManager != null) sensorManager.unregisterListener(this);
        sensorsActive = false;
    }
}
