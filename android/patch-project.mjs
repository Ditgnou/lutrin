// Ajoute au projet Android généré par Bubblewrap le serveur local de PDF (voir native/PdfServer.java)
import fs from 'node:fs';

export function patchProject(OUT, conf) {
  const pkgDir = OUT + '/app/src/main/java/' + conf.packageId.replace(/\./g, '/');
  for (const f of ['PdfServer.java', 'PdfKeepAliveService.java']) {
    fs.copyFileSync(new URL('./native/' + f, import.meta.url), pkgDir + '/' + f);
  }
  const la = pkgDir + '/LauncherActivity.java';
  let src = fs.readFileSync(la, 'utf8');
  const method = /@Override\s+protected Uri getLaunchingUrl\(\) \{[\s\S]*?\n    \}\n/;
  if (!method.test(src)) throw new Error('getLaunchingUrl introuvable dans LauncherActivity.java');
  src = src.replace(method, `@Override
    protected Uri getLaunchingUrl() {
        Uri uri = super.getLaunchingUrl();
        try {
            android.content.Intent in = getIntent();
            Uri data = in.getData();
            if (android.content.Intent.ACTION_VIEW.equals(in.getAction()) && data != null
                    && "content".equalsIgnoreCase(data.getScheme())) {
                String local = PdfServer.publish(this, data);
                try {
                    startService(new android.content.Intent(this, PdfKeepAliveService.class));
                } catch (Throwable t) {
                    android.util.Log.w("Lutrin", "Service de maintien impossible", t);
                }
                uri = uri.buildUpon().appendQueryParameter("pdf", local).build();
            }
        } catch (Throwable t) {
            android.util.Log.w("Lutrin", "Serveur local indisponible", t);
        }
        return uri;
    }
`);
  // Sans Internet validé par Android (mode avion, Wi-Fi sans accès, ...), pas de « Trusted Web Activity » :
  // elle exige une vérification sur Internet qui peut rester suspendue. On ouvre simplement Lutrin dans Chrome
  // (onglet personnalisé) : la copie hors ligne de Lutrin et le serveur local de PDF font le reste.
  const extra = `
    @Override
    protected void launchTwa() {
        try {
            android.content.Intent in = getIntent();
            boolean pdf = in != null && android.content.Intent.ACTION_VIEW.equals(in.getAction())
                    && in.getData() != null && "content".equalsIgnoreCase(in.getData().getScheme());
            if (pdf && !hasValidatedInternet()) {
                Uri url = getLaunchingUrl();
                androidx.browser.customtabs.CustomTabsIntent tab =
                        new androidx.browser.customtabs.CustomTabsIntent.Builder().setShowTitle(true).build();
                try {
                    getPackageManager().getPackageInfo("com.android.chrome", 0);
                    tab.intent.setPackage("com.android.chrome");
                } catch (Throwable ignored) { /* navigateur par défaut */ }
                tab.launchUrl(this, url);
                android.util.Log.i("Lutrin", "Pas d'Internet validé : ouverture directe dans Chrome (sans vérification)");
                finish();
                return;
            }
        } catch (Throwable t) {
            android.util.Log.w("Lutrin", "Ouverture directe impossible, mode normal", t);
        }
        super.launchTwa();
    }

    private boolean hasValidatedInternet() {
        try {
            android.net.ConnectivityManager cm =
                    (android.net.ConnectivityManager) getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
            android.net.Network n = cm.getActiveNetwork();
            if (n == null) return false;
            android.net.NetworkCapabilities c = cm.getNetworkCapabilities(n);
            return c != null && c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Throwable t) {
            return true;      // doute : comportement habituel
        }
    }
}
`;
  src = src.replace(/\}\s*$/, extra);
  fs.writeFileSync(la, src);

  const mf = OUT + '/app/src/main/AndroidManifest.xml';
  let man = fs.readFileSync(mf, 'utf8');
  if (!man.includes('android.permission.INTERNET')) man = man.replace(/(<manifest[^>]*>)/, '$1\n    <uses-permission android:name="android.permission.INTERNET" />');
  if (!man.includes('ACCESS_NETWORK_STATE')) man = man.replace(/(<manifest[^>]*>)/, '$1\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />');
  man = man.replace('</application>', '    <service android:name=".PdfKeepAliveService" android:exported="false" />\n    </application>');
  fs.writeFileSync(mf, man);
}
