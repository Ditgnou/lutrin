package io.github.ditgnou.lutrin;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLEncoder;
import java.security.SecureRandom;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Petit serveur HTTP local (127.0.0.1) qui remet à la page Lutrin le PDF reçu par « Ouvrir avec ».
 *
 * Pourquoi : Chrome ne transmet le fichier à une application web (mode « Trusted Web Activity »)
 * qu'après avoir vérifié sur Internet que l'application et le site vont ensemble. Hors connexion,
 * cette vérification peut échouer. Ici le fichier passe par la tablette elle-même : aucun réseau.
 *
 * Sécurité : écoute uniquement sur 127.0.0.1, adresse à jeton aléatoire, réponse réservée à l'origine
 * du site de Lutrin (CORS), fichiers temporaires supprimés après quelques minutes.
 */
public final class PdfServer {
    private static final String TAG = "LutrinPdfServer";
    private static final String ALLOWED_ORIGIN = "https://ditgnou.github.io";
    private static final long MAX_AGE_MS = 15 * 60 * 1000;

    private static final class Entry {
        final String name;
        final File file;
        final long created = System.currentTimeMillis();
        volatile boolean ready;
        volatile boolean failed;
        final Object lock = new Object();

        Entry(String name, File file) {
            this.name = name;
            this.file = file;
        }
    }

    private static final Map<String, Entry> ENTRIES = new ConcurrentHashMap<>();
    private static final SecureRandom RANDOM = new SecureRandom();
    private static ServerSocket server;
    private static int port;

    private PdfServer() {}

    /** Prépare le PDF (copie dans le cache de l'app) et renvoie l'adresse locale où la page le lira. */
    public static synchronized String publish(Context ctx, Uri source) throws IOException {
        ensureStarted();
        purgeOld(ctx);

        byte[] raw = new byte[12];
        RANDOM.nextBytes(raw);
        StringBuilder tok = new StringBuilder();
        for (byte b : raw) tok.append(String.format(Locale.ROOT, "%02x", b));
        String token = tok.toString();

        String name = displayName(ctx, source);
        File dir = new File(ctx.getCacheDir(), "incoming");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("Impossible de créer " + dir);
        final Entry entry = new Entry(name, new File(dir, token + ".pdf"));
        ENTRIES.put(token, entry);

        final Context app = ctx.getApplicationContext();
        final Uri src = source;
        Thread copier = new Thread(() -> {
            try (InputStream in = app.getContentResolver().openInputStream(src);
                 OutputStream out = new FileOutputStream(entry.file)) {
                if (in == null) throw new IOException("Fichier illisible");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } catch (Throwable t) {
                Log.w(TAG, "Copie du PDF impossible", t);
                entry.failed = true;
            } finally {
                entry.ready = true;
                synchronized (entry.lock) { entry.lock.notifyAll(); }
            }
        }, "lutrin-copie");
        copier.setDaemon(true);
        copier.start();

        String url = "http://127.0.0.1:" + port + "/" + token + "/"
                + URLEncoder.encode(name, "UTF-8").replace("+", "%20");
        Log.i(TAG, "PDF publié : " + url);
        return url;
    }

    private static void ensureStarted() throws IOException {
        if (server != null && !server.isClosed()) return;
        server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        port = server.getLocalPort();
        final ServerSocket ss = server;
        Thread loop = new Thread(() -> {
            while (!ss.isClosed()) {
                try {
                    final Socket s = ss.accept();
                    Thread t = new Thread(() -> handle(s), "lutrin-requete");
                    t.setDaemon(true);
                    t.start();
                } catch (IOException e) {
                    if (!ss.isClosed()) Log.w(TAG, "accept", e);
                }
            }
        }, "lutrin-serveur");
        loop.setDaemon(true);
        loop.start();
        Log.i(TAG, "Serveur local démarré sur 127.0.0.1:" + port);
    }

    private static void purgeOld(Context ctx) {
        long now = System.currentTimeMillis();
        for (Iterator<Map.Entry<String, Entry>> it = ENTRIES.entrySet().iterator(); it.hasNext(); ) {
            Entry e = it.next().getValue();
            if (now - e.created > MAX_AGE_MS) {
                //noinspection ResultOfMethodCallIgnored
                e.file.delete();
                it.remove();
            }
        }
        File[] left = new File(ctx.getCacheDir(), "incoming").listFiles();
        if (left != null) for (File f : left) if (now - f.lastModified() > MAX_AGE_MS) f.delete();
    }

    private static String displayName(Context ctx, Uri uri) {
        String name = null;
        try (Cursor c = ctx.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Throwable ignored) { /* on se rabat sur le dernier segment */ }
        if (name == null || name.trim().isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.trim().isEmpty()) name = "partition.pdf";
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (!name.toLowerCase(Locale.ROOT).endsWith(".pdf")) name += ".pdf";
        return name;
    }

    // ---------------------------------------------------------------- HTTP minimal

    private static void handle(Socket s) {
        try {
            s.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            // Lit les en-têtes jusqu'à la ligne vide
            ByteArrayOutputStream head = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) >= 0 && head.size() < 16384) {
                head.write(b);
                int n = head.size();
                if (n >= 4) {
                    byte[] a = head.toByteArray();
                    if (a[n - 4] == '\r' && a[n - 3] == '\n' && a[n - 2] == '\r' && a[n - 1] == '\n') break;
                }
            }
            String text = head.toString("ISO-8859-1");
            String[] lines = text.split("\r?\n");
            if (lines.length == 0 || lines[0].isEmpty()) return;
            String[] req = lines[0].split(" ");
            if (req.length < 2) return;
            String method = req[0], path = req[1];
            String origin = null;
            for (String l : lines) if (l.toLowerCase(Locale.ROOT).startsWith("origin:")) origin = l.substring(7).trim();

            if (origin != null && !ALLOWED_ORIGIN.equals(origin)) {
                respond(out, 403, "Forbidden", null, null, 0, origin, false);
                return;
            }
            if ("OPTIONS".equals(method)) {            // pré-vérification du navigateur (CORS / accès réseau local)
                respond(out, 204, "No Content", null, null, 0, origin, false);
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                respond(out, 405, "Method Not Allowed", null, null, 0, origin, false);
                return;
            }

            String[] seg = path.split("\\?")[0].split("/");        // "", token, nom
            Entry e = seg.length >= 2 ? ENTRIES.get(seg[1]) : null;
            if (e == null) {
                respond(out, 404, "Not Found", null, null, 0, origin, false);
                return;
            }
            long deadline = System.currentTimeMillis() + 120000;
            synchronized (e.lock) {
                while (!e.ready && System.currentTimeMillis() < deadline) e.lock.wait(500);
            }
            if (!e.ready || e.failed || !e.file.exists()) {
                respond(out, 500, "Internal Server Error", null, null, 0, origin, false);
                return;
            }
            respond(out, 200, "OK", "application/pdf", "HEAD".equals(method) ? null : e.file, e.file.length(), origin, true);
        } catch (Throwable t) {
            Log.w(TAG, "requête", t);
        } finally {
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    private static void respond(OutputStream out, int code, String reason, String type, File body,
                                long length, String origin, boolean hasBody) throws IOException {
        StringBuilder h = new StringBuilder();
        h.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
        if (origin != null) {
            h.append("Access-Control-Allow-Origin: ").append(ALLOWED_ORIGIN).append("\r\n");
            h.append("Access-Control-Allow-Private-Network: true\r\n");
            h.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
            h.append("Access-Control-Allow-Headers: *\r\n");
            h.append("Access-Control-Expose-Headers: Content-Length\r\n");
            h.append("Access-Control-Max-Age: 600\r\n");
            h.append("Vary: Origin\r\n");
        }
        h.append("Cache-Control: no-store\r\n");
        h.append("Connection: close\r\n");
        if (type != null) h.append("Content-Type: ").append(type).append("\r\n");
        h.append("Content-Length: ").append(hasBody ? length : 0).append("\r\n\r\n");
        out.write(h.toString().getBytes("ISO-8859-1"));
        if (body != null) {
            try (InputStream f = new FileInputStream(body)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = f.read(buf)) > 0) out.write(buf, 0, n);
            }
        }
        out.flush();
    }
}
