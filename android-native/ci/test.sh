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

log "BILAN"; [ $FAIL -eq 0 ] && echo "TOUT EST OK" || echo "ÉCHEC"
exit $FAIL
