package io.github.ditgnou.lutrinapp;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Lutrin natif : une vraie application Android qui affiche l'application web de Lutrin
 * (embarquée dans l'application, donc disponible sans aucun réseau), sans passer par Chrome.
 *
 * - les PDF reçus par « Ouvrir avec » / « Partager » sont servis à la page sous /__native/doc/<jeton>
 * - la page parle à l'application par l'objet JavaScript « LutrinNative » (voir Bridge)
 */
public class MainActivity extends Activity {
    private static final String TAG = "Lutrin";
    static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_CHOOSER = 11;

    /** PDF reçu de l'extérieur, en attente d'être pris en charge par la page. */
    private static final class Incoming {
        final Uri uri;
        final String name;
        final String token;

        Incoming(Uri uri, String name, String token) {
            this.uri = uri;
            this.name = name;
            this.token = token;
        }
    }

    private WebView web;
    private FrameLayout root;
    private WebViewAssetLoader loader;
    private boolean pageReady;
    private final Map<String, Incoming> docs = new HashMap<>();
    private final ArrayDeque<Incoming> pending = new ArrayDeque<>();
    private final SecureRandom random = new SecureRandom();
    private ValueCallback<Uri[]> chooserCallback;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#1c1c1e"));
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets b = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(b.left, b.top, b.right, b.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) WebView.setWebContentsDebuggingEnabled(true);   // tests automatiques uniquement

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#1c1c1e"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/", new AppPathHandler())
                .build();

        web.addJavascriptInterface(new Bridge(), "LutrinNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {                                   // liens externes : dans le navigateur
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException ignored) { /* rien à ouvrir */ }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                notifyIncoming();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooserCallback != null) chooserCallback.onReceiveValue(null);
                chooserCallback = callback;
                Intent in = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                in.addCategory(Intent.CATEGORY_OPENABLE);
                in.setType("application/pdf");
                in.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(in, REQ_CHOOSER);
                } catch (ActivityNotFoundException e) {
                    chooserCallback = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });

        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        handleIntent(getIntent());
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CHOOSER && chooserCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    result = new Uri[n];
                    for (int i = 0; i < n; i++) result[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            chooserCallback.onReceiveValue(result);
            chooserCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (web == null || !pageReady) { finish(); return; }
        // C'est Lutrin (la page) qui décide : fermer la partition, une fenêtre… ; sinon on quitte l'application
        web.evaluateJavascript("window.lutrinBack ? window.lutrinBack() : false", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.evaluateJavascript("window.lutrinPause&&window.lutrinPause()", null);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    // ------------------------------------------------------------------ PDF reçus de l'extérieur

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
        else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            if (Build.VERSION.SDK_INT >= 33) uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            else {
                @SuppressWarnings("deprecation") Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                uri = u;
            }
        }
        if (uri == null) return;
        byte[] raw = new byte[12];
        random.nextBytes(raw);
        StringBuilder tok = new StringBuilder();
        for (byte b : raw) tok.append(String.format(Locale.ROOT, "%02x", b));
        Incoming in = new Incoming(uri, displayName(uri), tok.toString());
        synchronized (docs) {
            docs.put(in.token, in);
            pending.add(in);
        }
        notifyIncoming();
    }

    private void notifyIncoming() {
        if (!pageReady || web == null) return;
        runOnUiThread(() -> web.evaluateJavascript("window.lutrinIncoming&&window.lutrinIncoming()", null));
    }

    private String displayName(Uri uri) {
        String name = null;
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Throwable ignored) { /* nom de secours ci-dessous */ }
        }
        if (name == null || name.trim().isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.trim().isEmpty()) name = "partition.pdf";
        return name;
    }

    // ------------------------------------------------------------------ fichiers servis à la page

    private File updateDir() {                       // mises à jour automatiques (étape ultérieure)
        return new File(getFilesDir(), "www-courant");
    }

    private static String mime(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".txt")) return "text/plain";
        if (p.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    private static WebResourceResponse status(int code, String reason) {
        return new WebResourceResponse("text/plain", "utf-8", code, reason, new HashMap<>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private final class AppPathHandler implements WebViewAssetLoader.PathHandler {
        @Override
        public WebResourceResponse handle(String path) {
            try {
                if (path.isEmpty()) path = "index.html";
                if (path.contains("..")) return status(403, "Forbidden");

                if (path.startsWith("__native/doc/")) {          // PDF reçu : lu directement chez son propriétaire
                    Incoming in;
                    synchronized (docs) { in = docs.get(path.substring("__native/doc/".length())); }
                    if (in == null) return status(404, "Not Found");
                    InputStream is = getContentResolver().openInputStream(in.uri);
                    if (is == null) return status(404, "Not Found");
                    Map<String, String> h = new HashMap<>();
                    h.put("Cache-Control", "no-store");
                    return new WebResourceResponse("application/pdf", null, 200, "OK", h, is);
                }

                File ota = new File(updateDir(), path);           // version plus récente téléchargée ?
                if (ota.isFile()) return new WebResourceResponse(mime(path), null, new FileInputStream(ota));
                return new WebResourceResponse(mime(path), null, getAssets().open("www/" + path));
            } catch (IOException e) {
                return status(404, "Not Found");
            } catch (Throwable t) {
                Log.w(TAG, "ressource " + path, t);
                return status(500, "Internal Server Error");
            }
        }
    }

    // ------------------------------------------------------------------ pont JavaScript

    private final class Bridge {
        /** Prochain PDF reçu (JSON {token, name}) ou chaîne vide. */
        @JavascriptInterface
        public String takePendingOpen() {
            Incoming in;
            synchronized (docs) { in = pending.poll(); }
            if (in == null) return "";
            try {
                return new JSONObject().put("token", in.token).put("name", in.name).toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "?";
            }
        }

        /** Plein écran « immersif » : barres système masquées (réapparaissent en glissant depuis le bord). */
        @JavascriptInterface
        public void setImmersive(final boolean on) {
            runOnUiThread(() -> {
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), root);
                if (on) {
                    c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    c.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    c.show(WindowInsetsCompat.Type.systemBars());
                }
            });
        }

        @JavascriptInterface
        public void keepScreenOn(final boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** Ferme l'application (retour depuis la bibliothèque). */
        @JavascriptInterface
        public void quit() {
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
