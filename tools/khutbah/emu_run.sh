set -x
P=app.basirah.glasses.phone; D=/sdcard/Android/data/$P/files
adb install -r -g emu/app.apk; unzip -p emu/app.apk classes.dex | strings | grep -c setWebContentsDebuggingEnabled
adb shell getprop ro.product.cpu.abilist; adb shell cat /proc/cpuinfo | grep -m1 flags | tr ' ' '\n' | grep -E '^(avx|avx2|fma|f16c)$' | tr '\n' ' '; echo
adb shell am start -n $P/app.basirah.glasses.MainActivity; sleep 8
adb shell mkdir -p $D/models
adb push emu/LFM2-1.2B-Q4_K_M.gguf $D/models/ && adb push emu/khutbah3min.wav $D/
adb shell am force-stop $P; adb logcat -c; adb shell am start -n $P/app.basirah.glasses.MainActivity
adb logcat -v time > logcat.txt 2>&1 &
python3 tools/khutbah/emu_cdp.py $P emu-khutbah.txt fr || true
python3 tools/khutbah/emu_quran.py $P emu/fatiha.wav emu-khutbah.txt || echo 'test Coran : échec' >> emu-khutbah.txt
sleep 2
adb logcat -d -b crash > crash.txt 2>&1
{ echo; echo '=== CRASH BUFFER ==='; tail -60 crash.txt; echo; echo '=== LOGCAT (erreurs / plantages) ==='; grep -vE 'Access denied|nativeloader|RecoverySnapshot' logcat.txt | grep -iE 'FATAL|AndroidRuntime|DEBUG  |lowmemorykiller.*kill|basirah|llama|onnx|chromium|Process .*died|SIGSEGV|SIGABRT' | tail -120; } >> emu-khutbah.txt
true
