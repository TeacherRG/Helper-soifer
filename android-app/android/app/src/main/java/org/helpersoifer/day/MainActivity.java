package org.helpersoifer.day;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LightMeterPlugin.class);   // датчик освещённости для экрана «Свет на столе»
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Системная «Назад»: шаг назад внутри приложения (страница сама решает, что закрыть: окно, перерыв,
        // страницу работы), а с «Главной» — обычный выход.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web != null && web.canGoBack()) {
                    web.goBack();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
