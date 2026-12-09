// Génère le projet Android (Trusted Web Activity) de Lutrin avec Bubblewrap.
// Utilisé par le robot GitHub Actions (.github/workflows/apk.yml).
import { TwaManifest, TwaGenerator, ConsoleLog } from '@bubblewrap/core';
import fs from 'node:fs';
import { patchProject } from './patch-project.mjs';

const SITE = process.env.SITE_URL || 'https://ditgnou.github.io/lutrin/';
const OUT = process.argv[2] || 'build';
const web = JSON.parse(fs.readFileSync(new URL('../manifest.webmanifest', import.meta.url)));
const conf = JSON.parse(fs.readFileSync(new URL('./app.json', import.meta.url)));

const twa = TwaManifest.fromWebManifestJson(new URL('manifest.webmanifest', SITE), web);
Object.assign(twa, {
  packageId: conf.packageId,
  name: 'Lutrin',
  launcherName: 'Lutrin',
  appVersionCode: conf.versionCode,
  appVersionName: conf.versionName,
  signingKey: { path: '../lutrin.keystore', alias: 'lutrin' },
  enableNotifications: false,
  fallbackType: 'customtabs',
  enableSiteSettingsShortcut: true,   // requis : la bibliothèque Google plante sans ce raccourci
  orientation: 'default',
  minSdkVersion: 24,              // Android 7 minimum (exigé par la bibliothèque Google)
});
if (process.env.ICON_BASE) {          // tests locaux uniquement
  twa.iconUrl = process.env.ICON_BASE + 'icons/icon-512.png';
  twa.maskableIconUrl = process.env.ICON_BASE + 'icons/icon-maskable-512.png';
}
// Android n'accepte que de vrais types MIME (« application/pdf »), pas des extensions (« .pdf »)
if (twa.shareTarget && twa.shareTarget.params && twa.shareTarget.params.files) {
  for (const f of twa.shareTarget.params.files) f.accept = f.accept.filter((a) => a.includes('/'));
}
console.log('fileHandlers', JSON.stringify(twa.fileHandlers), 'shareTarget', JSON.stringify(twa.shareTarget));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
await new TwaGenerator().createTwaProject(OUT, twa, new ConsoleLog('lutrin'));
// Serveur local : remet le PDF de « Ouvrir avec » à la page sans dépendre de la vérification
// Internet de Chrome (voir android/native/PdfServer.java et patch-project.mjs)
patchProject(OUT, conf);

// Pas de compression du code : elle renomme un composant interne de la
// bibliothèque Google, ce qui fait planter l'app à l'ouverture d'un PDF.
const gradleFile = OUT + '/app/build.gradle';
const gradle = fs.readFileSync(gradleFile, 'utf8');
if (!gradle.includes('minifyEnabled true')) throw new Error('minifyEnabled introuvable dans build.gradle');
fs.writeFileSync(gradleFile, gradle.replace('minifyEnabled true', 'minifyEnabled false'));
fs.writeFileSync(OUT + '/twa-manifest.json', JSON.stringify(twa.toJson(), null, 2));
console.log('Projet Android généré dans', OUT);
