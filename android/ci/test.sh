#!/bin/bash
# Test sur Android virtuel du cas réel : « Ouvrir avec » hors connexion APRÈS REDÉMARRAGE de la tablette.
# Depuis la racine du dépôt : bash android/ci/test.sh
# Attend android/Lutrin.apk (reconnu par Chrome) et android/Lutrin-unverified.apk (signature différente :
# Chrome refuse de le vérifier, comme hors connexion).
REAL=android/Lutrin.apk
UNV=android/Lutrin-unverified.apk
PKG=io.github.ditgnou.lutrin
FAIL=0

log() { echo; echo "######## $*"; }


wait_boot() {
  adb wait-for-device
  until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 3; done
  sleep 25
}
chrome_flags() {      # Chrome sans écran de bienvenue (et sans blocage « réseau local » dans l'émulateur)
  adb shell am set-debug-app --persistent com.android.chrome >/dev/null 2>&1
  adb shell "echo '_ --disable-fre --no-default-browser-check --no-first-run --disable-features=LocalNetworkAccessChecks' > /data/local/tmp/chrome-command-line"
}
network_off() {
  adb shell cmd connectivity airplane-mode enable >/dev/null 2>&1
  adb shell svc wifi disable; adb shell svc data disable
  sleep 8
  echo "réseau : $(adb shell 'ping -c1 -W2 8.8.8.8 >/dev/null 2>&1 && echo ACCESSIBLE || echo coupé' | tr -d '\r')"
}
scan_pdf() {
  adb push test.pdf /sdcard/Download/test.pdf >/dev/null
  adb shell content call --uri content://media/none --method scan_volume --arg external_primary >/dev/null 2>&1
  sleep 6
}
file_id() {
  adb shell content query --uri content://media/external/file --projection _id:_display_name | grep "test.pdf" | sed -E 's/.*_id=([0-9]+).*/\1/' | head -1
}
state() {
  adb forward --remove tcp:9222 >/dev/null 2>&1
  adb forward tcp:9222 localabstract:chrome_devtools_remote >/dev/null 2>&1
  (cd android/ci && node cdp.js)
}
open_with() {           # $1 = nom du scénario ; renvoie 0 si la partition s'est ouverte
  local name="$1" s="" ok=1 essai
  local id; id=$(file_id)
  [ -z "$id" ] && { scan_pdf; id=$(file_id); }
  # L'émulateur laisse parfois Chrome sans fenêtre : jusqu'à 3 essais (un utilisateur retoucherait le PDF)
  for essai in 1 2 3; do
    adb shell am force-stop com.android.chrome; adb shell am force-stop $PKG; sleep 4
    adb logcat -c
    echo "--- essai $essai"
    adb shell am start -W -a android.intent.action.VIEW -t application/pdf \
      -d "content://media/external/file/$id" --grant-read-uri-permission -n $PKG/.FileHandlingActivity0 | tail -2
    for i in $(seq 1 12); do
      sleep 4
      s=$(state)
      echo "$s" | grep -q '"reader":true' && { ok=0; break; }
      # une réponse de Chrome (page chargée) suffit : inutile de relancer, on laisse la page agir
      echo "$s" | grep -q '"mode"' && [ $i -ge 6 ] && break
    done
    [ $ok -eq 0 ] && break
    echo "$s" | grep -q '"mode"' && break                 # la page est là mais la partition ne s'est pas ouverte : vrai échec
    echo "--- Chrome sans fenêtre (aléa de l'émulateur) :"
    adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -2
  done
  echo "ÉTAT   [$name] : $s"
  [ -n "$FLAGGED" ] && LAST_SOURCES="$LAST_SOURCES
$(echo "$s" | grep -o '"source":"[^"]*"') $(echo "$s" | grep -o '"mode":"[^"]*"')"
  if [ $ok -ne 0 ]; then       # diagnostic : refait la requête depuis la page et rapporte l'erreur de Chrome
    local url; url=$(adb logcat -d | grep "PDF publié" | tail -1 | sed -E 's/.*PDF publié : //' | tr -d '\r')
    echo "adresse locale : ${url%/*}/<nom>"
    [ -n "$url" ] && (cd android/ci && node cdp.js sonde "$url")
  fi
  if [ $ok -eq 0 ]; then echo "VERDICT [$name] : PARTITION OUVERTE ✓"; else echo "VERDICT [$name] : PARTITION NON OUVERTE ✗"; fi
  echo "--- journal de l'application :"
  adb logcat -d | grep -E "LutrinPdfServer|Lutrin:|FATAL EXCEPTION" | grep -v "Shutting down VM" | tail -6
  return $ok
}

timeline() {            # $1 = nom : ouvre le PDF et note, toutes les 5 s, ce que fait Chrome (jusqu'à 150 s)
  local name="$1" t0 s id
  adb shell am force-stop com.android.chrome; adb shell am force-stop $PKG; sleep 4
  id=$(file_id); adb logcat -c
  t0=$(date +%s)
  adb shell am start -W -a android.intent.action.VIEW -t application/pdf \
    -d "content://media/external/file/$id" --grant-read-uri-permission -n $PKG/.FileHandlingActivity0 | tail -2
  for i in $(seq 1 30); do
    sleep 5
    s=$(state)
    echo "  [$name] +$(( $(date +%s) - t0 )) s : $(echo "$s" | sed -E 's/"titre":"[^"]*",//')"
    echo "$s" | grep -q '"reader":true' && { echo "VERDICT [$name] : PARTITION OUVERTE ✓ après $(( $(date +%s) - t0 )) s"; return 0; }
  done
  echo "VERDICT [$name] : PARTITION NON OUVERTE ✗ après 150 s"
  echo "--- journal :"
  adb logcat -d | grep -iE "LutrinPdfServer|OriginVerif|DigitalAsset|TrustedWeb|TWA|FATAL EXCEPTION" | tail -12 | cut -c1-240
  return 1
}

log "0. Préparation"
python3 android/ci/make_pdf.py test.pdf
wait_boot
chrome_flags
for k in 1 2 3 4 5; do adb install -r $REAL && break; sleep 10; done
adb shell pm list packages | grep $PKG
scan_pdf
echo "id du fichier : $(file_id)"

log "A. EN LIGNE : lancement par l'icône (la copie hors ligne de Lutrin s'installe, Chrome vérifie l'application)"
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 60
echo "ÉTAT   [A] : $(state)"

if [ "$ONLY" != "G" ]; then
log "B. EN LIGNE : Ouvrir avec (application reconnue par Chrome)"
open_with "B en ligne, application reconnue"
fi

if [ "$ONLY" = "G" ]; then
  log "G. WI-FI SANS INTERNET : la tablette se croit connectée mais aucune requête n'aboutit (proxy qui ne répond pas)"
  # la page est ouverte (étape A) : on impose d'abord le serveur local (interrupteur de test)
  (cd android/ci && node cdp.js eval "localStorage.setItem('lutrin.test.nolq','1'), 'ok'")
  adb shell settings put global http_proxy 10.255.255.1:3128
  sleep 8
  echo "réseau : $(adb shell 'ping -c1 -W2 8.8.8.8 >/dev/null 2>&1 && echo ACCESSIBLE || echo coupé' | tr -d '\r') ; proxy : $(adb shell settings get global http_proxy | tr -d '\r')"
  timeline "G2 Wi-Fi sans Internet, serveur local imposé"
  (cd android/ci && node cdp.js eval "localStorage.removeItem('lutrin.test.nolq'), 'ok'")
  timeline "G1 Wi-Fi sans Internet, méthode normale"
  adb shell settings put global http_proxy :0
  exit 0
fi

[ "$ONLY" = "B" ] && { echo "(diagnostic rapide : arrêt après B)"; exit 0; }

log "Interrupteur de test : à partir d'ici Lutrin ignore la méthode de Chrome (launchQueue) et ne peut recevoir le PDF que du SERVEUR LOCAL de l'application"
(cd android/ci && node cdp.js eval "localStorage.setItem('lutrin.test.nolq','1'), 'ok'")
FLAGGED=1; LAST_SOURCES=""

log "C. REDÉMARRAGE de la tablette puis MODE AVION : Ouvrir avec (application reconnue) — le cas réel"
adb reboot
wait_boot; chrome_flags; network_off
open_with "C redémarrage + avion, application reconnue"
C=$?

log "D. Application NON reconnue par Chrome (comme quand la vérification est impossible) + mode avion"
adb uninstall $PKG >/dev/null 2>&1
for k in 1 2 3; do adb install -r $UNV && break; sleep 8; done
open_with "D avion, application non reconnue"
D=$?

log "E. REDÉMARRAGE puis MODE AVION, application non reconnue"
adb reboot
wait_boot; chrome_flags; network_off
open_with "E redémarrage + avion, application non reconnue"
E=$?

log "BILAN"
echo "C (reconnue, redémarrage + avion)            : $([ $C -eq 0 ] && echo ouverte || echo NON ouverte)"
echo "D (non reconnue, avion)                      : $([ $D -eq 0 ] && echo ouverte || echo NON ouverte)"
echo "E (non reconnue, redémarrage + avion)        : $([ $E -eq 0 ] && echo ouverte || echo NON ouverte)"
# Le serveur local doit ouvrir la partition même quand Chrome ne reconnaît pas l'application
[ $C -eq 0 ] && [ $D -eq 0 ] && [ $E -eq 0 ] || FAIL=1
for sc in C D E; do :; done
echo "$LAST_SOURCES" | grep -c "serveur local" | xargs -I{} echo "scénarios C/D/E passés par le serveur local : {} sur 3"
[ "$(echo "$LAST_SOURCES" | grep -c "serveur local")" -eq 3 ] || { echo "ÉCHEC : la source n'est pas le serveur local dans tous les scénarios"; FAIL=1; }
echo "scénarios C/D/E ouverts directement dans Chrome (sans vérification d'application) : $(echo "$LAST_SOURCES" | grep -c '"mode":"browser"') sur 3"
[ "$(echo "$LAST_SOURCES" | grep -c '"mode":"browser"')" -eq 3 ] || { echo "ÉCHEC : sans Internet, l'application doit ouvrir Chrome directement"; FAIL=1; }
exit $FAIL
