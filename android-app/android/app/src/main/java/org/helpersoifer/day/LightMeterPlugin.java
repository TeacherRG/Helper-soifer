package org.helpersoifer.day;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * «Свет на столе»: показания датчика освещённости телефона, в люксах.
 * Из страницы приложения датчик недоступен (WebView его не отдаёт), поэтому читаем его здесь
 * и шлём событие «lux» не чаще пяти раз в секунду. Разрешений датчик не требует.
 */
@CapacitorPlugin(name = "LightMeter")
public class LightMeterPlugin extends Plugin implements SensorEventListener {

    private static final long MIN_GAP_MS = 200;

    private SensorManager manager;
    private Sensor sensor;
    private boolean wanted;     // экран измерения открыт
    private boolean listening;
    private long lastSent;

    @Override
    public void load() {
        manager = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        sensor = manager == null ? null : manager.getDefaultSensor(Sensor.TYPE_LIGHT);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (sensor == null) {
            call.unavailable("no light sensor");
            return;
        }
        wanted = true;
        listen();
        JSObject res = new JSObject();
        res.put("sensor", sensor.getName());
        res.put("max", sensor.getMaximumRange());
        call.resolve(res);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        wanted = false;
        unlisten();
        call.resolve();
    }

    private void listen() {
        if (listening || sensor == null) return;
        lastSent = 0;
        listening = manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI);
    }

    private void unlisten() {
        if (!listening) return;
        manager.unregisterListener(this);
        listening = false;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastSent < MIN_GAP_MS) return;
        lastSent = now;
        JSObject data = new JSObject();
        data.put("lux", event.values[0]);
        notifyListeners("lux", data);
    }

    @Override
    public void onAccuracyChanged(Sensor s, int accuracy) {}

    // приложение свернули — датчик не держим; вернулись на экран измерения — включаем снова
    @Override
    protected void handleOnPause() {
        unlisten();
    }

    @Override
    protected void handleOnResume() {
        if (wanted) listen();
    }

    @Override
    protected void handleOnDestroy() {
        unlisten();
    }
}
