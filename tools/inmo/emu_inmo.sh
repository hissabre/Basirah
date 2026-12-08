# Lancé dans l'émulateur INMO-like. Captures dans out/, compte rendu dans out/emu-inmo.txt
mkdir -p out; R=out/emu-inmo.txt; P=app.basirah.glasses.inmo
log() { echo "$*" | tee -a $R; }
shot() { adb exec-out screencap -p > out/$1.png; log "capture $1.png"; }
log "=== Émulateur INMO-like ==="
adb shell wm density 160; adb shell wm size; adb shell wm density
log "Android $(adb shell getprop ro.build.version.release) API $(adb shell getprop ro.build.version.sdk)"
log "Affichage web : $(adb shell dumpsys webviewupdate | grep -iE 'Current WebView package|versionName' | head -3 | tr -s ' ' | tr '\n' ' ')"
adb install -r app.apk 2>&1 | tail -1 | tee -a $R
adb logcat -c
log "--- premier lancement, micro PAS encore autorisé (comme sur des lunettes neuves) ---"
adb shell am start -n $P/app.basirah.glasses.MainActivity
sleep 2; shot 01-demarrage-2s
sleep 4; shot 02-6s
sleep 14; shot 03-20s
log "--- touche OK (66, toucher du pavé) : écouter → demande du micro ---"; adb shell input keyevent 66; sleep 3; shot 04-ok-demande-micro
log "--- navigation dans la fenêtre d'Android : flèche droite puis OK ---"; adb shell input keyevent 22; sleep 1; shot 04b-fleche; adb shell input keyevent 66; sleep 3; shot 04c-apres-choix
log "micro : $(adb shell dumpsys package $P | grep -m1 RECORD_AUDIO | tr -s ' ')"
adb shell input keyevent 66; sleep 3; shot 04d-ok-encore
adb shell pm grant $P android.permission.RECORD_AUDIO
adb shell input keyevent 66; sleep 2
log "--- glisser avant (22) ---"; adb shell input keyevent 22; sleep 2; shot 05-droite
log "--- double toucher = Retour (4) : réglages ---"; adb shell input keyevent 4; sleep 2; shot 06-reglages
adb shell input keyevent 20; sleep 1; shot 07-reglages-bas
adb shell input keyevent 4; sleep 2; shot 08-retour
log "--- bague en mode souris : clic ---"; adb shell input mouse tap 320 240; sleep 3; shot 09-clic-souris
adb shell input mouse tap 320 240; sleep 2
log "--- appui long 1 doigt (289) ---"; adb shell input keyevent 289; sleep 2; shot 10-appui-long
log "--- 6 appuis rapides sur OK : rapport ---"; for i in 1 2 3 4 5 6; do adb shell input keyevent 66; done; sleep 3; shot 11-rapport
pip install -q websocket-client >/dev/null 2>&1; adb shell input keyevent 4; adb shell input keyevent 4; sleep 2
adb shell pm grant $P android.permission.RECORD_AUDIO; adb shell am force-stop $P; adb shell am start -n $P/app.basirah.glasses.MainActivity; sleep 15
python3 tools/inmo/emu_okdbg.py $P $R || true; shot 12-apres-debug
log ""; log "=== Historique enregistré par l'application (sonde, incidents) ==="
adb shell run-as $P cat files/crash-history.txt 2>&1 | head -150 | tee -a $R
log ""; log "=== Journal (erreurs page et appli) ==="
adb logcat -d -v brief | grep -iE "chromium|console|basirah|AndroidRuntime|FATAL|WebView" | grep -v "^D/" | tail -120 | tee -a $R
