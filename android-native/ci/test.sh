#!/bin/bash
# Test de l'application NATIVE sur Android virtuel. Depuis la racine du dépôt : bash android-native/ci/test.sh
APK=android-native/Lutrin-natif-debug.apk
PKG=io.github.ditgnou.lutrinapp
FAIL=0
log() { echo; echo "######## $*"; }

wait_boot() {
  adb wait-for-device
  until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 3; done
  sleep 25
}
network_off() {
  adb shell cmd connectivity airplane-mode enable >/dev/null 2>&1
  adb shell svc wifi disable; adb shell svc data disable
  sleep 8
  echo "réseau : $(adb shell 'ping -c1 -W2 8.8.8.8 >/dev/null 2>&1 && echo ACCESSIBLE || echo coupé' | tr -d '\r')"
}
scan_pdfs() {
  adb push test.pdf /sdcard/Download/test.pdf >/dev/null
  adb push autre.pdf /sdcard/Download/autre.pdf >/dev/null
  adb shell content call --uri content://media/none --method scan_volume --arg external_primary >/dev/null 2>&1
  sleep 6
}
file_id() { adb shell content query --uri content://media/external/file --projection _id:_display_name | grep "$1" | sed -E 's/.*_id=([0-9]+).*/\1/' | head -1; }
state() {
  local pid; pid=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
  [ -z "$pid" ] && { echo '{"erreur":"application non lancée"}'; return; }
  adb forward --remove tcp:9222 >/dev/null 2>&1
  adb forward tcp:9222 localabstract:webview_devtools_remote_$pid >/dev/null 2>&1
  (cd android/ci && timeout 25 node cdp.js)
}
wait_for() {       # $1 = motif attendu dans l'état ; $2 = nom ; renvoie 0 si trouvé en 60 s
  local s="" i
  for i in $(seq 1 10); do sleep 4; s=$(state); echo "$s" | grep -q "$1" && break; done
  echo "ÉTAT   [$2] : $s"
  if echo "$s" | grep -q "$1"; then echo "VERDICT [$2] : OK ✓"; return 0; fi
  echo "VERDICT [$2] : ÉCHEC ✗"; adb logcat -d | grep -E "Lutrin|FATAL EXCEPTION|AndroidRuntime|chromium.*(ERROR|Uncaught)" | tail -12; return 1
}
open_with() {      # $1 = fichier ; ouvre comme « Ouvrir avec → Lutrin »
  local id; id=$(file_id "$1")
  adb shell am start -a android.intent.action.VIEW -t application/pdf -d "content://media/external/file/$id" \
    --grant-read-uri-permission -n $PKG/.MainActivity | tail -1
}

js() {             # exécute du JavaScript dans la page et affiche le résultat
  local pid; pid=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
  adb forward --remove tcp:9222 >/dev/null 2>&1
  adb forward tcp:9222 localabstract:webview_devtools_remote_$pid >/dev/null 2>&1
  (cd android/ci && timeout 90 node cdp.js eval "$1")
}
DATA=/sdcard/Android/data/$PKG/files

log "0. Préparation"
python3 android/ci/make_pdf.py test.pdf "Partition A"
python3 android/ci/make_pdf.py autre.pdf "Partition B"
wait_boot
for k in 1 2 3 4 5; do adb install -r $APK && break; sleep 10; done
adb shell pm list packages | grep $PKG
scan_pdfs
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS >/dev/null 2>&1

log "1. Lancement par l'icône : la bibliothèque s'affiche"
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
wait_for '"version":"version 3[0-9]\|"version":"version [4-9]' "1 icône" || FAIL=1

log "2. Ouvrir avec : première partition"
open_with test.pdf
wait_for '"reader":true' "2 ouvrir avec A" || FAIL=1
echo "$(state)" | grep -q 'application native' && echo "source : application native ✓" || { echo "source inattendue"; FAIL=1; }

log "3. Ouvrir avec pendant que l'application tourne : seconde partition (nouveau fichier)"
open_with autre.pdf
wait_for '"titre":"autre"' "3 ouvrir avec B" || FAIL=1

log "3b. Étape 3 : export de la bibliothèque dans un dossier, par le pont Android"
js "(async () => { const { NativeDir } = await import('./native.js'); const dir = new NativeDir(LutrinNative.testDir(), 'essai', []);
  window.__lutrinLib.exportLibraryTo(dir);
  for (let i = 0; i < 150; i++) { await new Promise(r => setTimeout(r, 200)); if (!document.getElementById('dialog').hidden) break; }
  const titre = document.getElementById('dialogTitle').textContent; document.querySelector('#dialogButtons button').click();
  return JSON.stringify({ titre, index: LutrinNative.fileExists(dir.treeUri, JSON.stringify(['Lutrin-bibliotheque']), 'lutrin-bibliotheque.json') }); })()"
echo "--- fichiers écrits :"; adb shell "ls -l $DATA/Lutrin-bibliotheque" | tail -5
adb shell "head -c 8 $DATA/Lutrin-bibliotheque/test.pdf" | grep -q '%PDF-' && echo "PDF exporté valide ✓" || { echo "export invalide"; FAIL=1; }
adb shell "grep -c version $DATA/Lutrin-bibliotheque/lutrin-bibliotheque.json" | grep -q '^1' && echo "index écrit ✓" || { echo "index absent"; FAIL=1; }

log "3b2. Import de la bibliothèque exportée : on vide la bibliothèque puis on la réimporte depuis le dossier"
js "(async () => { const { NativeDir } = await import('./native.js'); const { db } = window.__lutrinLib;
  const avant = (await db.all('meta')).length;
  for (const m of await db.all('meta')) { await db.del('meta', m.id); await db.del('files', m.id); }
  const vide = (await db.all('meta')).length;
  const dir = new NativeDir(LutrinNative.testDir(), 'essai', []);
  window.__lutrinLib.importLibraryFrom(dir);
  for (let i = 0; i < 150; i++) { await new Promise(r => setTimeout(r, 200)); if (!document.getElementById('dialog').hidden) break; }
  const titre = document.getElementById('dialogTitle').textContent; const msg = document.getElementById('dialogText') ? document.getElementById('dialogText').textContent : '';
  document.querySelector('#dialogButtons button').click();
  return JSON.stringify({ avant, vide, apres: (await db.all('meta')).length, titre, msg }); })()" | tee /tmp/imp.txt
grep -q '"titre":"Import terminé"' /tmp/imp.txt && grep -qE '"apres":([2-9])' /tmp/imp.txt && echo "bibliothèque réimportée ✓" || { echo "import raté"; FAIL=1; }

log "3c. Étape 3 : « Sauvegarder » dans le fichier d'origine (annotation Ink écrite dans le PDF)"
js "(async () => { const { NativeFileHandle } = await import('./native.js'); const { db } = window.__lutrinLib;
  const id = (await db.all('meta')).find(m => m.name.startsWith('autre')).id;
  await db.put('kv', new NativeFileHandle(LutrinNative.testDir() + '/sauvegarde.pdf', 'sauvegarde.pdf'), 'handle:' + id);
  const v = document.getElementById('viewer'); const mk = (t, x) => new PointerEvent(t, { pointerId: 50, pointerType: 'pen', clientX: x, clientY: 400, pressure: 0.5, bubbles: true, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(mk('pointerdown', 120)); for (let x = 140; x <= 600; x += 20) v.dispatchEvent(mk('pointermove', x)); v.dispatchEvent(mk('pointerup', 600));
  await new Promise(r => setTimeout(r, 900));
  document.getElementById('btnSaveFile').click();
  await new Promise(r => setTimeout(r, 4000));
  return 'sauvegarde demandée'; })()"
adb shell "ls -l $DATA/sauvegarde.pdf" | tail -1
adb shell "head -c 8 $DATA/sauvegarde.pdf" | grep -q '%PDF-' && echo "fichier réécrit ✓" || { echo "fichier non écrit"; FAIL=1; }
adb shell "grep -c LutrinStroke $DATA/sauvegarde.pdf" | grep -q '^[1-9]' && echo "annotation Ink présente dans le PDF ✓" || { echo "annotation absente"; FAIL=1; }

log "3c2. PDF reçu par « Ouvrir avec » SANS droit d'écriture : Sauvegarder enregistre sous le même nom dans le dossier habituel, sans question"
adb shell "rm -f $DATA/autre.pdf; rm -rf $DATA/Lutrin-bibliotheque"      # (la copie exportée en 3b contient aussi un autre.pdf)
js "(async () => { const { NativeDir } = await import('./native.js'); const { db } = window.__lutrinLib;
  const id = (await db.all('meta')).find(m => m.name.startsWith('autre')).id;
  await db.del('kv', 'handle:' + id);                                   // aucun droit d'écriture sur le fichier reçu
  await db.put('kv', new NativeDir(LutrinNative.testDir(), 'essai', []), 'saveDir');   // dossier habituel déjà choisi une fois
  const v = document.getElementById('viewer'); const mk = (t, x) => new PointerEvent(t, { pointerId: 51, pointerType: 'pen', clientX: x, clientY: 500, pressure: 0.5, bubbles: true, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(mk('pointerdown', 150)); for (let x = 170; x <= 550; x += 20) v.dispatchEvent(mk('pointermove', x)); v.dispatchEvent(mk('pointerup', 550));
  await new Promise(r => setTimeout(r, 900));
  document.getElementById('btnSaveFile').click();
  await new Promise(r => setTimeout(r, 4000));
  return JSON.stringify({ dialogue: document.getElementById('dialog').hidden ? '' : document.getElementById('dialogTitle').textContent }); })()"
adb shell "ls -l $DATA/autre.pdf" | tail -1
adb shell "grep -c LutrinStroke $DATA/autre.pdf" | grep -q '^[1-9]' && echo "enregistré sous le même nom, annotation présente, sans question ✓" || { echo "non enregistré"; FAIL=1; }

log "3c2b. Le fichier du même nom existe dans un SOUS-dossier du dossier choisi : c'est lui qui est remplacé (pas de doublon)"
js "(async () => { const { db } = window.__lutrinLib; const id = (await db.all('meta')).find(m => m.name.startsWith('autre')).id; await db.del('kv', 'handle:' + id); return 'oublié'; })()"
adb shell "mkdir -p $DATA/sous && cp $DATA/autre.pdf $DATA/sous/autre.pdf && rm -f $DATA/autre.pdf && echo -n > $DATA/sous/autre.pdf"
js "(async () => { document.getElementById('btnSaveFile').click(); await new Promise(r => setTimeout(r, 4000)); return 'clic'; })()"
adb shell "grep -c LutrinStroke $DATA/sous/autre.pdf" | grep -q '^[1-9]' && echo "fichier du sous-dossier remplacé ✓" || { echo "sous-dossier non remplacé"; FAIL=1; }
adb shell "ls $DATA/autre.pdf" 2>&1 | grep -q "No such" && echo "aucun doublon à la racine ✓" || { echo "doublon créé"; FAIL=1; }
adb shell "rm -rf $DATA/sous"
js "(async () => { const { db } = window.__lutrinLib; const id = (await db.all('meta')).find(m => m.name.startsWith('autre')).id; const h = await db.get('kv', 'handle:' + id); await db.del('kv', 'handle:' + id); return h && h.name; })()" | grep -q autre && echo "emplacement retenu pour les enregistrements suivants ✓" || { echo "emplacement non retenu"; FAIL=1; }

log "3c3. Dossier habituel pas encore choisi : une seule demande claire, et l'annulation ne casse rien"
js "(async () => { const { db } = window.__lutrinLib; await db.del('kv', 'saveDir');
  document.getElementById('btnSaveFile').click();
  for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 200)); if (!document.getElementById('dialog').hidden) break; }
  return document.getElementById('dialogTitle').textContent; })()"
js "document.querySelector('#dialogButtons .primary-btn').click(), 'clic'"
sleep 6
adb shell dumpsys activity activities | grep -qiE "topResumedActivity.*documentsui" && echo "sélecteur de dossier Android ouvert après la question ✓" || { echo "sélecteur non ouvert"; FAIL=1; }
adb shell input keyevent KEYCODE_BACK; sleep 4
wait_for '"reader":true' "3c4 après annulation, rien de cassé" || FAIL=1

log "3c5. Autorisation « Accès à tous les fichiers » ACCORDÉE : enregistrement DANS LE FICHIER D'ORIGINE, sans aucune question"
adb shell appops set $PKG MANAGE_EXTERNAL_STORAGE allow
echo "avant : $(adb shell 'ls -l /sdcard/Download/autre.pdf' | tail -1)"
adb shell "grep -c LutrinStroke /sdcard/Download/autre.pdf" | grep -q '^0' && echo "original sans annotation au départ ✓"
open_with autre.pdf
wait_for '"titre":"autre"' "3c5a fichier rouvert par Ouvrir avec" || FAIL=1
js "(async () => { const v = document.getElementById('viewer'); const mk = (t, x) => new PointerEvent(t, { pointerId: 52, pointerType: 'pen', clientX: x, clientY: 450, pressure: 0.5, bubbles: true, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(mk('pointerdown', 130)); for (let x = 150; x <= 560; x += 20) v.dispatchEvent(mk('pointermove', x)); v.dispatchEvent(mk('pointerup', 560));
  await new Promise(r => setTimeout(r, 900));
  document.getElementById('btnSaveFile').click();
  await new Promise(r => setTimeout(r, 4500));
  return JSON.stringify({ dialogue: document.getElementById('dialog').hidden ? '' : document.getElementById('dialogTitle').textContent }); })()"
echo "après : $(adb shell 'ls -l /sdcard/Download/autre.pdf' | tail -1)"
adb shell "grep -c LutrinStroke /sdcard/Download/autre.pdf" | grep -q '^[1-9]' && echo "fichier d'origine modifié sur place, annotation présente, sans question ✓" || { echo "fichier d'origine NON modifié"; FAIL=1; }
[ "$(adb shell 'ls -a /sdcard/Download' | grep -c 'lutrin-')" = "0" ] && echo "aucun fichier temporaire laissé ✓" || { echo "fichier temporaire oublié"; FAIL=1; }

log "3c6. Autorisation pas encore accordée : demande unique expliquée, puis repli propre"
adb shell appops set $PKG MANAGE_EXTERNAL_STORAGE default       # Android redémarre alors l'application
sleep 5
adb shell am force-stop $PKG; sleep 3
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
wait_for '"reader":false' "3c6a application relancée" || FAIL=1
adb logcat -c
open_with autre.pdf
if ! wait_for '"titre":"autre"' "3c6b fichier rouvert (1er essai)" >/dev/null 2>&1; then
  echo "1er essai sans résultat : nouvel essai"; adb shell input keyevent KEYCODE_BACK; sleep 2; open_with autre.pdf
fi
wait_for '"titre":"autre"' "3c6b fichier rouvert" || { js "document.getElementById('dialogText') ? document.getElementById('dialogText').textContent : document.getElementById('dialog').textContent"; adb shell "ls -l /sdcard/Download/autre.pdf; content query --uri content://media/external/file --projection _id:_size:_display_name --where \"_display_name='autre.pdf'\""; adb logcat -d | grep -E "Lutrin|chromium.*(ERROR|Console)|FATAL" | tail -10 | cut -c1-240; FAIL=1; }
js "(async () => { document.getElementById('btnSaveFile').click();
  for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 200)); if (!document.getElementById('dialog').hidden) break; }
  return document.getElementById('dialogTitle').textContent; })()" | tee /tmp/titre1.txt
grep -q "Autorisation unique" /tmp/titre1.txt && echo "demande unique affichée ✓" || { echo "demande absente"; FAIL=1; }
js "document.querySelector('#dialogButtons .primary-btn').click(), 'clic'"
sleep 6
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1
adb shell dumpsys activity activities | grep -qiE "topResumedActivity.*(settings|ManageAppAllFiles|AllFiles)" && echo "réglages Android « Accès à tous les fichiers » ouverts ✓" || { echo "réglages non détectés"; FAIL=1; }
adb shell input keyevent KEYCODE_BACK; sleep 5
js "(async () => { for (let i = 0; i < 30; i++) { if (!document.getElementById('dialog').hidden) break; await new Promise(r => setTimeout(r, 200)); } return document.getElementById('dialogTitle').textContent; })()" | tee /tmp/titre2.txt
grep -q "Dossier de vos partitions" /tmp/titre2.txt && echo "repli : dossier d'enregistrement proposé ✓" || { echo "repli absent : $(cat /tmp/titre2.txt)"; FAIL=1; }
js "document.querySelector('#dialogButtons .subtle-btn').click(), 'clic'"
wait_for '"reader":true' "3c7 rien de cassé" || FAIL=1
adb shell appops set $PKG MANAGE_EXTERNAL_STORAGE allow

log "3d. Étape 3 : partage (menu d'Android)"
js "(async () => { await navigator.share({ files: [new File([new Uint8Array([37,80,68,70,45])], 'essai.pdf', { type: 'application/pdf' })], title: 'Objet essai' }); return 'partage lancé'; })()"
sleep 4
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1
adb shell dumpsys activity activities | grep -qiE "topResumedActivity.*(Chooser|Resolver|Intent)" && echo "menu Partager affiché ✓" || { echo "menu Partager non détecté"; FAIL=1; }
adb shell "ls $(echo /data/data/$PKG)/cache/partage" 2>/dev/null | head -2
adb shell input keyevent KEYCODE_BACK; sleep 3

log "3e. Étape 3 : annulation du sélecteur de dossier (le choix ne doit rien casser)"
js "window.__sel = 'attente'; window.showDirectoryPicker().then(() => window.__sel = 'choisi', e => window.__sel = e.name); 'sélecteur ouvert'"
sleep 6
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1
adb shell dumpsys activity activities | grep -qiE "topResumedActivity.*documentsui" && echo "sélecteur de dossier Android affiché ✓" || { echo "sélecteur non détecté"; FAIL=1; }
adb shell input keyevent KEYCODE_BACK; sleep 4
js "window.__sel" | grep -q AbortError && echo "annulation reconnue (AbortError) ✓" || { echo "annulation non reconnue : $(js 'window.__sel')"; FAIL=1; }
wait_for '"reader":true' "3f partition toujours ouverte" || FAIL=1

log "4. Bouton retour : lecteur -> bibliothèque -> sortie de l'application"
adb logcat -c
adb shell input keyevent KEYCODE_BACK; sleep 3
echo "--- juste après le retour : $(adb shell pidof $PKG | tr -d '\r' | wc -w) processus ; au premier plan :"
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1
adb logcat -d | grep -E "Lutrin|FATAL EXCEPTION|AndroidRuntime|chromium.*(ERROR|Uncaught)|ActivityTaskManager.*(finish|Destroy)" | tail -8 | cut -c1-220
wait_for '"reader":false' "4a retour vers la bibliothèque" || FAIL=1
echo "$(state)" | grep -q '"biblio":[2-9]' && echo "bibliothèque : au moins 2 partitions ✓" || { echo "bibliothèque incomplète"; FAIL=1; }
adb shell input keyevent KEYCODE_BACK; sleep 3
echo "application encore lancée après le 2e retour : $(adb shell pidof $PKG | tr -d '\r' | wc -w) processus"
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1

log "5. REDÉMARRAGE de la tablette puis MODE AVION : la bibliothèque est conservée, Ouvrir avec fonctionne"
adb reboot
wait_boot; network_off
open_with test.pdf
wait_for '"reader":true' "5a redémarrage + avion, ouvrir avec" || FAIL=1
adb shell input keyevent KEYCODE_BACK; sleep 3
wait_for '"biblio":[2-9]' "5b bibliothèque conservée après redémarrage" || FAIL=1

log "6. Mise à jour automatique : des fichiers plus récents déposés sont utilisés au lancement suivant"
js "(async () => { const L = window.LutrinNative; const fs = ['index.html','app.js','native.js','style.css','manifest.webmanifest'];
  if (!L.updateBegin()) return 'début refusé';
  for (const f of fs) { let t = await (await fetch('/' + f)).text(); if (f === 'app.js') t = t.replace(/APP_VERSION = '\\d+'/, \"APP_VERSION = '999'\"); if (!L.updatePut(f, t)) return 'écriture ' + f; }
  return L.updateCommit('lutrin-v999') ? 'déposé ' + L.webVersion() : 'validation refusée'; })()"
adb shell am force-stop $PKG; sleep 3
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
wait_for 'version 999' "6a nouvelle version utilisée au lancement" || FAIL=1
js "window.LutrinNative.webVersion()" | grep -q "lutrin-v999" && echo "version annoncée par l'application ✓" || { echo "version non annoncée"; FAIL=1; }

log "BILAN"; [ $FAIL -eq 0 ] && echo "TOUT EST OK" || echo "ÉCHEC"
exit $FAIL
