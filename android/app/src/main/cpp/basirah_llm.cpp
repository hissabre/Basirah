#include <algorithm>
#include "basirah_llm.h"
#include "llama.h"
#include <vector>
#include <cstring>
#include <mutex>
#include <cmath>

struct BlModel { llama_model *model = nullptr; llama_context *ctx = nullptr; const llama_vocab *vocab = nullptr; int n_ctx = 0; std::mutex mu; float conf[3] = {1, 1, 0}; };

static std::once_flag g_init;

BlModel *bl_load(const char *path, int n_threads, std::string &err) {
  std::call_once(g_init, [] { llama_backend_init(); });
  llama_model_params mp = llama_model_default_params();
  mp.n_gpu_layers = 0;
  llama_model *model = llama_model_load_from_file(path, mp);
  if (!model) { err = "modèle illisible"; return nullptr; }
  llama_context_params cp = llama_context_default_params();
  cp.n_ctx = 1024; cp.n_batch = 256; cp.n_ubatch = 256; cp.n_threads = n_threads; cp.n_threads_batch = n_threads;
  llama_context *ctx = llama_init_from_model(model, cp);
  if (!ctx) { llama_model_free(model); err = "contexte impossible (mémoire ?)"; return nullptr; }
  auto *m = new BlModel(); m->model = model; m->ctx = ctx; m->vocab = llama_model_get_vocab(model); m->n_ctx = (int)llama_n_ctx(ctx);
  return m;
}

static std::string piece(const llama_vocab *v, llama_token t) {
  char buf[256]; int n = llama_token_to_piece(v, t, buf, sizeof buf, 0, false);
  if (n < 0) { std::vector<char> b(-n); n = llama_token_to_piece(v, t, b.data(), (int)b.size(), 0, false); return std::string(b.data(), n > 0 ? n : 0); }
  return std::string(buf, n);
}

std::string bl_chat(BlModel *m, const std::string &system, const std::string &user, int max_tokens, std::string &err) {
  std::lock_guard<std::mutex> lk(m->mu);
  // modèle de discussion du fichier GGUF (Gemma : pas de rôle système séparé, il est fusionné par le modèle)
  const char *tmpl = llama_model_chat_template(m->model, nullptr);
  llama_chat_message msgs[2] = { { "system", system.c_str() }, { "user", user.c_str() } };
  std::vector<char> buf(8192);
  int n = llama_chat_apply_template(tmpl, msgs, 2, true, buf.data(), (int)buf.size());
  if (n > (int)buf.size()) { buf.resize(n + 1); n = llama_chat_apply_template(tmpl, msgs, 2, true, buf.data(), (int)buf.size()); }
  if (n < 0) { // modèle inconnu : système + utilisateur dans un seul message
    std::string u = system + "\n\n" + user; llama_chat_message one[1] = { { "user", u.c_str() } };
    n = llama_chat_apply_template(tmpl, one, 1, true, buf.data(), (int)buf.size());
    if (n < 0) { err = "modèle de discussion non pris en charge"; return ""; }
  }
  std::string prompt(buf.data(), n);
  std::vector<llama_token> toks(prompt.size() + 16);
  int nt = llama_tokenize(m->vocab, prompt.c_str(), (int)prompt.size(), toks.data(), (int)toks.size(), true, true);
  if (nt < 0) { toks.resize(-nt); nt = llama_tokenize(m->vocab, prompt.c_str(), (int)prompt.size(), toks.data(), (int)toks.size(), true, true); }
  if (nt <= 0 || nt + max_tokens >= m->n_ctx) { err = "texte trop long"; return ""; }
  toks.resize(nt);
  llama_memory_clear(llama_get_memory(m->ctx), true);
  // Le texte est donné au modèle par morceaux (au plus n_batch jetons à la fois), sinon llama.cpp s'arrête net.
  const int nb = (int)llama_n_batch(m->ctx);
  for (int i = 0; i < nt; i += nb) {
    llama_batch batch = llama_batch_get_one(toks.data() + i, std::min(nb, nt - i));
    if (llama_decode(m->ctx, batch) != 0) { err = "décodage impossible"; return ""; }
  }
  llama_sampler *smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
  llama_sampler_chain_add(smpl, llama_sampler_init_greedy());
  std::string out;
  // confiance du modèle : probabilité de chaque mot choisi (moyenne géométrique, minimum, nombre de mots peu sûrs)
  const int nv = llama_vocab_n_tokens(m->vocab); double slp = 0; int ng = 0, nlow = 0; float pmin = 1;
  for (int i = 0; i < max_tokens; i++) {
    const float *lg = llama_get_logits_ith(m->ctx, -1);
    llama_token t = llama_sampler_sample(smpl, m->ctx, -1);
    if (lg) { float mx = lg[0]; for (int k = 1; k < nv; k++) mx = std::max(mx, lg[k]); double z = 0; for (int k = 0; k < nv; k++) z += std::exp((double)lg[k] - mx);
      float p = (float)(std::exp((double)lg[t] - mx) / z); if (!llama_vocab_is_eog(m->vocab, t)) { slp += std::log(std::max(p, 1e-9f)); ng++; pmin = std::min(pmin, p); if (p < 0.35f) nlow++; } }
    if (llama_vocab_is_eog(m->vocab, t)) break;
    out += piece(m->vocab, t);
    llama_batch b = llama_batch_get_one(&t, 1);
    if (llama_decode(m->ctx, b) != 0) { err = "décodage interrompu"; break; }
  }
  llama_sampler_free(smpl);
  m->conf[0] = ng ? (float)std::exp(slp / ng) : 1; m->conf[1] = pmin; m->conf[2] = ng ? (float)nlow / ng : 0;
  return out;
}

void bl_conf(BlModel *m, float out[3]) { for (int i = 0; i < 3; i++) out[i] = m ? m->conf[i] : 0; }
void bl_free(BlModel *m) { if (!m) return; llama_free(m->ctx); llama_model_free(m->model); delete m; }
