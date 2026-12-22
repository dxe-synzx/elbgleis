package app.elbgleis;

import android.content.Intent;
import android.view.View;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Brücke zur Live-Anzeige: Inhalt und Zeiten liefert die Web-App, Android zeigt sie nur an. */
@CapacitorPlugin(name = "LiveTrip")
public class LivePlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        JSObject data = call.getData();
        LiveService running = LiveService.running;
        try {
            if (running != null) running.show(data);
            else if (!data.optString("key").equals(LiveService.dismissed)) {
                ContextCompat.startForegroundService(getContext(), new Intent(getContext(), LiveService.class).putExtra("data", data.toString()));
            }
            call.resolve();
        } catch (Exception e) {
            // Android verbietet den Start aus dem Hintergrund; beim nächsten Öffnen klappt es wieder.
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), LiveService.class));
        call.resolve();
    }

    /** Chromium friert unsichtbare Seiten nach fünf Minuten ein; während einer Fahrt müssen die Echtzeiten weiterlaufen. */
    @Override
    protected void handleOnStop() {
        View web = getBridge().getWebView();
        web.postDelayed(() -> {
            if (LiveService.running != null && getActivity().getWindow().getDecorView().getWindowVisibility() != View.VISIBLE) web.dispatchWindowVisibilityChanged(View.VISIBLE);
        }, 1000);
    }

    @Override
    protected void handleOnDestroy() {
        // Ohne Web-App gibt es keine frischen Zeiten, also auch keine Anzeige.
        getContext().stopService(new Intent(getContext(), LiveService.class));
    }
}
