// Test hors Android du traducteur (même code que l'application) : bl_test modele.gguf
#include "basirah_llm.h"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <cstring>
int main(int argc, char **argv) {
  std::string err; auto t0 = std::chrono::steady_clock::now();
  BlModel *m = bl_load(argv[1], 4, err); if (!m) { printf("LOAD FAIL %s\n", err.c_str()); return 1; }
  if (argc > 2) { // étalonnage du garde-fou : phrases reconnues réelles et phrases brouillées → confiance du modèle
    const char *SYS = "You are a live interpreter for a Friday sermon (khutbah) or religious lesson at al-Masjid al-Haram, translating Arabic speech into English for pilgrims. You receive the sentence the speaker is currently saying, possibly still incomplete. Translate it faithfully, without adding anything. Use the usual Islamic terms (Allah, the Prophet \xef\xb7\xba). The Arabic comes from speech recognition and may contain errors: if a word is unclear, leave it out rather than guessing, and never invent people, animals, places or events that are not in the Arabic. If the whole sentence cannot be understood, reply with exactly: ...";
    std::ifstream f(argv[2]); std::string line;
    while (std::getline(f, line)) {
      auto tab = line.find('\t'); if (tab == std::string::npos) continue;
      auto t1 = std::chrono::steady_clock::now(); std::string e2;
      std::string r = bl_chat(m, SYS, "Current sentence:\n" + line.substr(tab + 1), 120, e2); float c[3]; bl_conf(m, c);
      for (auto &ch : r) if (ch == '\n' || ch == '\t') ch = ' ';
      printf("CAL\t%s\t%.3f\t%.3f\t%.3f\t%.2f\t%s\t%s\n", line.substr(0, tab).c_str(), c[0], c[1], c[2], std::chrono::duration<double>(std::chrono::steady_clock::now() - t1).count(), r.c_str(), line.substr(tab + 1).c_str());
    }
    bl_free(m); return 0;
  }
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
