// Test hors Android du traducteur (même code que l'application) : bl_test modele.gguf
#include "basirah_llm.h"
#include <chrono>
#include <cstdio>
int main(int argc, char **argv) {
  std::string err; auto t0 = std::chrono::steady_clock::now();
  BlModel *m = bl_load(argv[1], 4, err); if (!m) { printf("LOAD FAIL %s\n", err.c_str()); return 1; }
  printf("load %.1fs\n", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count());
  const char *sys = "You translate Friday sermons (khutbahs) heard at al-Masjid al-Haram from Arabic into %s, for pilgrims. Translate faithfully and completely, in clear natural language. Answer in %s only, with the translation only.";
  const char *ar[] = { "للبشر ولعٌ فطري بتلمُّس الأخبار وقبول الشائعات واصطيادها في الهواء قبل وقوعها", "إن الحوادث المستحكمة والأخبار العامة التي تتعلق بأساسات الأمة ليس لها إلا التثبت الدقيق والتأني" };
  for (const char *lang : { "English", "French" }) for (const char *a : ar) {
    char s[600]; snprintf(s, sizeof s, sys, lang, lang); t0 = std::chrono::steady_clock::now();
    std::string r = bl_chat(m, s, std::string("Translate this passage (one piece of a longer sermon, translate only this piece):\n") + a, 200, err);
    printf("[%s %.1fs] %s %s\n", lang, std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count(), r.c_str(), err.c_str());
  }
  { // texte long (plus de 256 jetons) : ne doit pas arrêter l'application
    std::string a; for (int i = 0; i < 6; i++) a += std::string(ar[i % 2]) + " ";
    char s[600]; snprintf(s, sizeof s, sys, "English", "English"); t0 = std::chrono::steady_clock::now();
    std::string r = bl_chat(m, s, "Previous sentence:\n" + a + "\nCurrent sentence:\n" + a, 160, err);
    printf("[LONG %.1fs] %s %s\n", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count(), r.substr(0, 200).c_str(), err.c_str());
  }
  bl_free(m); return 0;
}
