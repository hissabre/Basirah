#include <jni.h>
#include <string>
#include "basirah_llm.h"

static std::string js(JNIEnv *e, jstring s) { const char *c = e->GetStringUTFChars(s, nullptr); std::string r(c); e->ReleaseStringUTFChars(s, c); return r; }
static jstring jstr(JNIEnv *e, const std::string &s) {
  // chaîne UTF-8 -> Java (NewStringUTF n'accepte que le « UTF-8 modifié » : on passe par un tableau d'octets)
  jbyteArray b = e->NewByteArray((jsize)s.size()); e->SetByteArrayRegion(b, 0, (jsize)s.size(), (const jbyte *)s.data());
  jclass sc = e->FindClass("java/lang/String"); jmethodID ctor = e->GetMethodID(sc, "<init>", "([BLjava/lang/String;)V");
  return (jstring)e->NewObject(sc, ctor, b, e->NewStringUTF("UTF-8"));
}
extern "C" {
JNIEXPORT jlong JNICALL Java_app_basirah_glasses_Llm_nLoad(JNIEnv *e, jclass, jstring path, jint threads, jobjectArray errOut) {
  std::string err; BlModel *m = bl_load(js(e, path).c_str(), threads, err);
  if (!m) e->SetObjectArrayElement(errOut, 0, jstr(e, err));
  return (jlong)m;
}
JNIEXPORT jstring JNICALL Java_app_basirah_glasses_Llm_nChat(JNIEnv *e, jclass, jlong h, jstring sys, jstring user, jint max, jobjectArray errOut) {
  std::string err; std::string r = bl_chat((BlModel *)h, js(e, sys), js(e, user), max, err);
  if (!err.empty()) e->SetObjectArrayElement(errOut, 0, jstr(e, err));
  return jstr(e, r);
}
JNIEXPORT jfloatArray JNICALL Java_app_basirah_glasses_Llm_nConf(JNIEnv *e, jclass, jlong h) {
  float c[3]; bl_conf((BlModel *)h, c); jfloatArray a = e->NewFloatArray(3); e->SetFloatArrayRegion(a, 0, 3, c); return a;
}
JNIEXPORT void JNICALL Java_app_basirah_glasses_Llm_nFree(JNIEnv *, jclass, jlong h) { bl_free((BlModel *)h); }
}
