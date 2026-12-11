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

import android.util.Base64;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.documentfile.provider.DocumentFile;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.FileOutputStream;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import android.content.UriPermission;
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
    private static final int REQ_DIR = 12, REQ_PDF = 13;
    private int dirCallId = -1, pdfCallId = -1;
    private final Map<Integer, OutputStream> writers = new ConcurrentHashMap<>();
    private final Map<Integer, File> writerFiles = new ConcurrentHashMap<>();
    private final AtomicInteger writerSeq = new AtomicInteger(1);
    private final Map<Integer, File[]> writerRename = new ConcurrentHashMap<>();   // id -> {temporaire, destination}
    private int allFilesCallId = -1;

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
        if (requestCode == REQ_DIR) {
            int id = dirCallId; dirCallId = -1;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri tree = data.getData();
                persist(tree, data);
                DocumentFile d = DocumentFile.fromTreeUri(this, tree);
                try {
                    resolveCall(id, new JSONObject().put("uri", tree.toString()).put("name", d != null && d.getName() != null ? d.getName() : "dossier"));
                } catch (Exception e) { resolveCall(id, null); }
            } else resolveCall(id, null);
            return;
        }
        if (requestCode == REQ_PDF) {
            int id = pdfCallId; pdfCallId = -1;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri u = data.getData();
                persist(u, data);
                String name = displayName(u);
                try {
                    resolveCall(id, new JSONObject().put("uri", u.toString()).put("name", name).put("token", registerDoc(u, name)));
                } catch (Exception e) { resolveCall(id, null); }
            } else resolveCall(id, null);
            return;
        }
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

    /** Répond à un appel JavaScript asynchrone (window.__nativeResult dans native.js). */
    private void resolveCall(int callId, JSONObject result) {
        final String js = "window.__nativeResult(" + callId + "," + (result == null ? "null" : JSONObject.quote(result.toString())) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    private String registerDoc(Uri uri, String name) {
        byte[] raw = new byte[12];
        random.nextBytes(raw);
        StringBuilder tok = new StringBuilder();
        for (byte b : raw) tok.append(String.format(Locale.ROOT, "%02x", b));
        Incoming in = new Incoming(uri, name, tok.toString());
        synchronized (docs) { docs.put(in.token, in); }
        return in.token;
    }

    private void persist(Uri uri, Intent data) {
        try {
            getContentResolver().takePersistableUriPermission(uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Throwable t) {
            Log.w(TAG, "Permission durable impossible pour " + uri, t);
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
        tryPersist(uri, intent);
        synchronized (docs) {
            docs.put(in.token, in);
            pending.add(in);
        }
        notifyIncoming();
    }

    private void tryPersist(Uri uri, Intent intent) {
        if ((intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) == 0) return;
        persist(uri, intent);
    }

    private boolean hasWritePermission(String uri) {
        for (UriPermission p : getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().toString().equals(uri) && p.isWritePermission()) return true;
        }
        return canWriteNow(uri);        // droit d'écriture accordé pour cette session par l'application d'origine
    }

    private boolean canWriteNow(String uri) {
        try {
            return checkUriPermission(Uri.parse(uri), android.os.Process.myPid(), android.os.Process.myUid(),
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    private DocumentFile walk(String treeUri, String pathJson, boolean create) throws Exception {
        DocumentFile cur = DocumentFile.fromTreeUri(this, Uri.parse(treeUri));
        if (cur == null) throw new IOException("Dossier inaccessible");
        JSONArray path = new JSONArray(pathJson);
        for (int i = 0; i < path.length(); i++) {
            String seg = path.getString(i);
            DocumentFile next = cur.findFile(seg);
            if (next == null && create) next = cur.createDirectory(seg);
            if (next == null || !next.isDirectory()) throw new IOException("Sous-dossier introuvable : " + seg);
            cur = next;
        }
        return cur;
    }

    private boolean hasAllFiles() {
        return Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (allFilesCallId >= 0) {                      // retour des réglages « Accès à tous les fichiers »
            int id = allFilesCallId;
            allFilesCallId = -1;
            try { resolveCall(id, new JSONObject().put("granted", hasAllFiles())); } catch (Exception e) { resolveCall(id, null); }
        }
    }

    /** Chemin réel du fichier derrière une adresse « content:// », ou null si on ne peut pas le savoir avec certitude. */
    private String resolveFilePath(Uri uri) {
        String candidate = null;
        try {
            if ("file".equals(uri.getScheme())) candidate = uri.getPath();
            String auth = uri.getAuthority();
            if (candidate == null && "com.android.externalstorage.documents".equals(auth)) {
                String id = DocumentsContract.getDocumentId(uri);
                int i = id.indexOf(':');
                String vol = id.substring(0, i), rel = id.substring(i + 1);
                candidate = ("primary".equalsIgnoreCase(vol) ? "/storage/emulated/0/" : "/storage/" + vol + "/") + rel;
            }
            if (candidate == null && auth != null && auth.contains("files.provider")) {       // Files de Google
                String dec = Uri.decode(uri.getEncodedPath());
                int k = dec.indexOf("file://");
                if (k >= 0) candidate = dec.substring(k + 7);
            }
            if (candidate == null) {                                                           // MediaStore, Téléchargements…
                try (Cursor c = getContentResolver().query(uri, new String[]{"_data"}, null, null, null)) {
                    if (c != null && c.moveToFirst() && c.getString(0) != null && c.getString(0).startsWith("/")) candidate = c.getString(0);
                } catch (Throwable ignored) { /* colonne absente */ }
            }
        } catch (Throwable t) {
            Log.w(TAG, "resolveFilePath", t);
        }
        if (candidate == null || !candidate.startsWith("/storage/")) return null;
        // Vérification : le fichier existe et c'est bien celui qu'on a ouvert (même taille)
        File f = new File(candidate);
        if (!f.isFile() || !f.getName().toLowerCase(Locale.ROOT).endsWith(".pdf")) return null;
        long size = -1;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) size = c.getLong(0);
        } catch (Throwable ignored) { /* taille inconnue */ }
        if (size >= 0 && f.length() != size) return null;
        return candidate;
    }

    private int addWriter(OutputStream os, File cacheFile) {
        int id = writerSeq.getAndIncrement();
        writers.put(id, os);
        if (cacheFile != null) writerFiles.put(id, cacheFile);
        return id;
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

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    private int bundledNumber() {
        try (InputStream is = getAssets().open("www/version.txt")) {
            return Integer.parseInt(new String(is.readAllBytes(), "UTF-8").replaceAll("\\D", ""));
        } catch (Throwable t) { return 0; }
    }

    private static int numberIn(File f) {
        try (InputStream is = new FileInputStream(f)) {
            return Integer.parseInt(new String(is.readAllBytes(), "UTF-8").replaceAll("\\D", ""));
        } catch (Throwable t) { return -1; }
    }

    /** Dossier des fichiers téléchargés : utilisé seulement s'il est complet et plus récent que ceux de l'application. */
    private File updateDir() {
        File d = new File(getFilesDir(), "www-courant");
        File v = new File(d, "version.txt");
        if (v.isFile() && numberIn(v) > bundledNumber()) return d;
        return new File(getFilesDir(), "www-inutilise");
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

    private boolean isDebuggable() {
        return (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    /** Dossier d'essai « file:/// » (versions de test uniquement). */
    private File testFile(String treeUri, String pathJson, String name) throws Exception {
        if (!isDebuggable()) throw new SecurityException("réservé aux tests");
        File f = new File(Uri.parse(treeUri).getPath());
        JSONArray path = new JSONArray(pathJson);
        for (int i = 0; i < path.length(); i++) f = new File(f, path.getString(i).replace("/", "_"));
        return name == null ? f : new File(f, name);
    }

    private final class Bridge {
        /** Prochain PDF reçu (JSON {token, name}) ou chaîne vide. */
        @JavascriptInterface
        public String takePendingOpen() {
            Incoming in;
            synchronized (docs) { in = pending.poll(); }
            if (in == null) return "";
            try {
                return new JSONObject().put("token", in.token).put("name", in.name)
                        .put("uri", in.uri.toString()).put("writable", hasWritePermission(in.uri.toString()))
                        .put("path", resolveFilePath(in.uri)).toString();
            } catch (Exception e) {
                return "";
            }
        }

        /** Mise à jour automatique : début (dossier de travail vide). */
        @JavascriptInterface
        public boolean updateBegin() {
            try {
                File st = new File(getFilesDir(), "www-nouveau");
                deleteTree(st);
                return st.mkdirs();
            } catch (Throwable t) { return false; }
        }

        /** Mise à jour automatique : dépose un fichier texte (contenu en UTF-8). */
        @JavascriptInterface
        public boolean updatePut(String name, String text) {
            try {
                if (name.contains("..") || name.startsWith("/")) return false;
                File f = new File(new File(getFilesDir(), "www-nouveau"), name);
                f.getParentFile().mkdirs();
                try (OutputStream os = new java.io.FileOutputStream(f)) { os.write(text.getBytes("UTF-8")); }
                return true;
            } catch (Throwable t) { return false; }
        }

        /** Mise à jour automatique : fin ; le numéro de version est écrit en dernier (= mise à jour complète). */
        @JavascriptInterface
        public boolean updateCommit(String version) {
            try {
                File st = new File(getFilesDir(), "www-nouveau");
                try (OutputStream os = new java.io.FileOutputStream(new File(st, "version.txt"))) { os.write(version.getBytes("UTF-8")); }
                File cur = new File(getFilesDir(), "www-courant");
                deleteTree(cur);
                return st.renameTo(cur);
            } catch (Throwable t) { return false; }
        }

        /** Version des fichiers réellement utilisés (téléchargés ou embarqués). */
        @JavascriptInterface
        public String webVersion() {
            File v = new File(updateDir(), "version.txt");
            if (v.isFile()) { try (InputStream is = new FileInputStream(v)) { return new String(is.readAllBytes(), "UTF-8").trim(); } catch (Throwable ignored) { } }
            try (InputStream is = getAssets().open("www/version.txt")) { return new String(is.readAllBytes(), "UTF-8").trim(); } catch (Throwable t) { return ""; }
        }

        /** Relance complètement l'application (prend en compte une mise à jour téléchargée). */
        @JavascriptInterface
        public void restartApp() {
            runOnUiThread(() -> {
                Intent i = getPackageManager().getLaunchIntentForPackage(getPackageName());
                if (i != null) {
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                    startActivity(i);
                }
                new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(
                    () -> android.os.Process.killProcess(android.os.Process.myPid()), 400);
            });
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


        // ---------------------------------------------------------------- dossiers et fichiers (équivalents de Chrome)

        /** Choix d'un dossier (droit durable). Réponse asynchrone : {uri, name} ou null. */
        @JavascriptInterface
        public void chooseDir(final int callId) {
            runOnUiThread(() -> {
                dirCallId = callId;
                Intent in = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                in.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                try { startActivityForResult(in, REQ_DIR); }
                catch (ActivityNotFoundException e) { dirCallId = -1; resolveCall(callId, null); }
            });
        }

        /** Choix d'un fichier PDF existant (droit durable de lecture ET d'écriture). Réponse : {uri, name, token} ou null. */
        @JavascriptInterface
        public void pickPdf(final int callId) {
            runOnUiThread(() -> {
                pdfCallId = callId;
                Intent in = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                in.addCategory(Intent.CATEGORY_OPENABLE);
                in.setType("application/pdf");
                in.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try { startActivityForResult(in, REQ_PDF); }
                catch (ActivityNotFoundException e) { pdfCallId = -1; resolveCall(callId, null); }
            });
        }

        /** Jeton pour relire un fichier déjà connu (fetch('/__native/doc/<jeton>')). */
        @JavascriptInterface
        public String registerUri(String uri) {
            Uri u = Uri.parse(uri);
            return registerDoc(u, displayName(u));
        }

        @JavascriptInterface
        public boolean hasPermission(String uri) {
            if (uri.startsWith("file:///")) return isDebuggable();
            return hasWritePermission(uri);
        }

        @JavascriptInterface
        public String ensureDir(String treeUri, String pathJson) {
            try {
                if (treeUri.startsWith("file:///")) { File d = testFile(treeUri, pathJson, null); return d.isDirectory() || d.mkdirs() ? "ok" : "err:mkdirs"; }
                walk(treeUri, pathJson, true);
                return "ok";
            } catch (Throwable t) { return "err:" + t.getMessage(); }
        }

        @JavascriptInterface
        public boolean fileExists(String treeUri, String dirPathJson, String name) {
            try {
                if (treeUri.startsWith("file:///")) return testFile(treeUri, dirPathJson, name).exists();
                return walk(treeUri, dirPathJson, false).findFile(name) != null;
            } catch (Throwable t) { return false; }
        }

        /** Noms des sous-dossiers d'un dossier choisi (JSON). */
        @JavascriptInterface
        public String listSubdirs(String treeUri, String dirPathJson) {
            JSONArray out = new JSONArray();
            try {
                if (treeUri.startsWith("file:///")) {
                    File[] kids = testFile(treeUri, dirPathJson, null).listFiles();
                    if (kids != null) for (File k : kids) if (k.isDirectory()) out.put(k.getName());
                } else {
                    for (DocumentFile k : walk(treeUri, dirPathJson, false).listFiles()) if (k.isDirectory() && k.getName() != null) out.put(k.getName());
                }
            } catch (Throwable ignored) { }
            return out.toString();
        }

        /** Jeton pour lire un fichier d'un dossier choisi (fetch('/__native/doc/<jeton>')) ; vide si absent. */
        @JavascriptInterface
        public String treeFileToken(String treeUri, String dirPathJson, String name) {
            try {
                if (treeUri.startsWith("file:///")) {
                    File f = testFile(treeUri, dirPathJson, name);
                    return f.isFile() ? registerDoc(Uri.fromFile(f), name) : "";
                }
                DocumentFile f = walk(treeUri, dirPathJson, false).findFile(name);
                return f != null && f.isFile() ? registerDoc(f.getUri(), name) : "";
            } catch (Throwable t) { return ""; }
        }

        /** Ouvre (ou crée) un fichier dans un dossier choisi ; renvoie l'identifiant d'écriture, ou -1. */
        @JavascriptInterface
        public int beginWriteTree(String treeUri, String dirPathJson, String name, String mime) {
            try {
                if (treeUri.startsWith("file:///")) {
                    File f = testFile(treeUri, dirPathJson, name);
                    //noinspection ResultOfMethodCallIgnored
                    f.getParentFile().mkdirs();
                    return addWriter(new FileOutputStream(f), null);
                }
                DocumentFile dir = walk(treeUri, dirPathJson, true);
                DocumentFile f = dir.findFile(name);
                if (f == null) f = dir.createFile(mime, name);
                if (f == null || f.isDirectory()) return -1;
                OutputStream os = getContentResolver().openOutputStream(f.getUri(), "wt");
                return os == null ? -1 : addWriter(os, null);
            } catch (Throwable t) {
                Log.w(TAG, "beginWriteTree", t);
                return -1;
            }
        }

        /** Ouvre un fichier existant (choisi avec pickPdf ou reçu) pour le réécrire entièrement. */
        @JavascriptInterface
        public int beginWriteUri(String uri) {
            try {
                OutputStream os = getContentResolver().openOutputStream(Uri.parse(uri), "wt");
                return os == null ? -1 : addWriter(os, null);
            } catch (Throwable t) {
                Log.w(TAG, "beginWriteUri", t);
                return -1;
            }
        }

        /** Fichier temporaire à partager. */
        @JavascriptInterface
        public int beginWriteCache(String name) {
            try {
                File dir = new File(getCacheDir(), "partage");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 3600_000L) f.delete();
                File f = new File(dir, name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_"));
                return addWriter(new FileOutputStream(f), f);
            } catch (Throwable t) {
                Log.w(TAG, "beginWriteCache", t);
                return -1;
            }
        }

        @JavascriptInterface
        public boolean writeChunk(int id, String base64) {
            OutputStream os = writers.get(id);
            if (os == null) return false;
            try {
                os.write(Base64.decode(base64, Base64.NO_WRAP));
                return true;
            } catch (Throwable t) {
                Log.w(TAG, "writeChunk", t);
                return false;
            }
        }

        @JavascriptInterface
        public String endWrite(int id) {
            OutputStream os = writers.remove(id);
            if (os == null) return "err:inconnu";
            try {
                os.flush();
                os.close();
                File[] ren = writerRename.remove(id);
                if (ren != null && !ren[0].renameTo(ren[1])) {          // remplace le fichier d'origine
                    if (!ren[1].delete() || !ren[0].renameTo(ren[1])) return "err:remplacement impossible";
                }
                if (ren != null) {            // Android doit relire la nouvelle taille, sinon une réouverture est tronquée
                    android.media.MediaScannerConnection.scanFile(MainActivity.this,
                        new String[]{ren[1].getAbsolutePath()}, new String[]{"application/pdf"}, null);
                }
                return "ok";
            } catch (Throwable t) {
                return "err:" + t.getMessage();
            }
        }

        /** Menu « Partager » d'Android pour un fichier écrit avec beginWriteCache. */
        @JavascriptInterface
        public String shareCache(String name, String subject, String mime) {
            try {
                File f = new File(new File(getCacheDir(), "partage"), name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_"));
                if (!f.isFile()) return "err:fichier absent";
                final Uri u = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", f);
                final Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime);
                send.putExtra(Intent.EXTRA_STREAM, u);
                send.putExtra(Intent.EXTRA_SUBJECT, subject);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> startActivity(Intent.createChooser(send, subject)));
                return "ok";
            } catch (Throwable t) {
                return "err:" + t.getMessage();
            }
        }


        // ---------------------------------------------------------------- fichier d'origine retrouvé par son chemin

        @JavascriptInterface
        public boolean hasAllFiles() {
            return MainActivity.this.hasAllFiles();
        }

        /** Ouvre les réglages Android « Accès à tous les fichiers » pour Lutrin ; réponse {granted} au retour. */
        @JavascriptInterface
        public void requestAllFiles(final int callId) {
            if (MainActivity.this.hasAllFiles()) {
                try { resolveCall(callId, new JSONObject().put("granted", true)); } catch (Exception e) { resolveCall(callId, null); }
                return;
            }
            runOnUiThread(() -> {
                allFilesCallId = callId;
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())));
                } catch (Throwable t1) {
                    try { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                    catch (Throwable t2) { allFilesCallId = -1; resolveCall(callId, null); }
                }
            });
        }

        /**
         * Réécrit un fichier PDF existant (celui qu'on vient d'ouvrir) : écriture dans un fichier temporaire voisin,
         * puis remplacement, pour ne jamais laisser un fichier à moitié écrit.
         */
        @JavascriptInterface
        public int beginWriteFile(String path) {
            try {
                if (!MainActivity.this.hasAllFiles()) return -1;
                File target = new File(path).getCanonicalFile();
                if (!target.getPath().startsWith("/storage/") || !target.isFile()
                        || !target.getName().toLowerCase(Locale.ROOT).endsWith(".pdf")) return -1;
                File tmp = new File(target.getParentFile(), ".lutrin-" + target.getName() + ".tmp");
                int id = addWriter(new FileOutputStream(tmp), null);
                writerRename.put(id, new File[]{tmp, target});
                return id;
            } catch (Throwable t) {
                Log.w(TAG, "beginWriteFile", t);
                return -1;
            }
        }

        /** Dossier d'essai (versions de test uniquement) : évite d'avoir à piloter le sélecteur Android. */
        @JavascriptInterface
        public String testDir() {
            if (!isDebuggable()) return "";
            File d = getExternalFilesDir(null);
            return d == null ? "" : Uri.fromFile(d).toString();
        }

        /** Ferme l'application (retour depuis la bibliothèque). */
        @JavascriptInterface
        public void quit() {
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
