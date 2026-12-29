package org.helpersoifer.day;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LightMeterPlugin.class);   // датчик освещённости для экрана «Свет на столе»
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
