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
  fs.writeFileSync(la, src);

  const mf = OUT + '/app/src/main/AndroidManifest.xml';
  let man = fs.readFileSync(mf, 'utf8');
  if (!man.includes('android.permission.INTERNET')) man = man.replace(/(<manifest[^>]*>)/, '$1\n    <uses-permission android:name="android.permission.INTERNET" />');
  man = man.replace('</application>', '    <service android:name=".PdfKeepAliveService" android:exported="false" />\n    </application>');
  fs.writeFileSync(mf, man);
}
