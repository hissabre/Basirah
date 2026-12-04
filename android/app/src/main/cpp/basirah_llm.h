// Traducteur hors ligne Basirah : un modèle de langue GGUF (Gemma 3n E2B) via llama.cpp, sans réseau.
#pragma once
#include <string>
struct BlModel;
// Charge le modèle (fichier .gguf). Renvoie nullptr et remplit err en cas d'échec.
BlModel *bl_load(const char *path, int n_threads, std::string &err);
// Un échange système + utilisateur avec le modèle de discussion du modèle ; décodage glouton, max_tokens au plus.
std::string bl_chat(BlModel *m, const std::string &system, const std::string &user, int max_tokens, std::string &err);
// Confiance du dernier échange : [moyenne géométrique des probabilités, minimum, part des mots peu sûrs (p < 0,35)].
void bl_conf(BlModel *m, float out[3]);
void bl_free(BlModel *m);
