package io.github.ditgnou.lutrin;

import android.app.Service;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * Service sans interface qui garde l'application en vie quelques minutes, le temps que la page
 * Lutrin vienne lire le PDF sur le serveur local (Android peut sinon arrêter l'application en
 * arrière-plan dès que Chrome passe au premier plan).
 */
public class PdfKeepAliveService extends Service {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::stopSelf, 10 * 60 * 1000);
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
