"""Find Qur'an quotations inside an Arabic transcript (ASR output) so the published translation can be shown.
Text is reduced to a consonant skeleton (no diacritics, no alif/hamza seats, no spaces) to absorb the
Uthmani vs ordinary spelling differences (السموت / السماوات, يايها / يا أيها) and small ASR errors."""
import json, os, re
from difflib import SequenceMatcher

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
DROP = re.compile(r'[ً-ٰٟۖ-ۭـ\sءآأإاٱٴ]')
def skel(t: str) -> str:
    t = DROP.sub('', t)
    t = t.replace('ى', 'ي').replace('ة', 'ه').replace('ؤ', 'و').replace('ئ', 'ي')
    return re.sub(r'[^ء-ي]', '', t)

class Quran:
    def __init__(self, k=10):
        vs = json.load(open(os.path.join(ROOT, 'data', 'quran-hafs-uthmani.json')))['verses']
        self.vs = [(s, a) for s, a, _ in vs]
        parts, self.owner = [], []
        for i, (_, _, t) in enumerate(vs):
            sk = skel(t); parts.append(sk); self.owner += [i] * len(sk)
        self.text = ''.join(parts); self.k = k; self.vlen = [len(x) for x in parts]
        self.vwords = [set(skel(w) for w in t.split()) for _, _, t in vs]
        self.idx = {}
        for p in range(len(self.text) - k + 1): self.idx.setdefault(self.text[p:p + k], []).append(p)
        self.tr = {}
        for lang, f in (('en', 'en.sahih.txt'), ('fr', 'fr.hamidullah.txt')):
            for line in open(os.path.join(ROOT, 'data', 'translations', f)):
                p = line.rstrip('\n').split('|', 2)
                if len(p) == 3 and p[0].isdigit(): self.tr[(lang, int(p[0]), int(p[1]))] = p[2]

    def find(self, words, min_chars=22, min_ratio=0.86):
        """words: list of transcript words. Returns [(w_start, w_end, first_verse_idx, last_verse_idx, ratio)]."""
        sk, wof = '', []
        for wi, w in enumerate(words):
            s = skel(w); sk += s; wof += [wi] * len(s)
        k, out, p = self.k, [], 0
        while p <= len(sk) - k:
            hits = self.idx.get(sk[p:p + k])
            if not hits or len(hits) > 60: p += 1; continue
            best = None
            for q in hits:
                # extend forward allowing small differences
                L = min(len(sk) - p, len(self.text) - q, 900)
                sm = SequenceMatcher(None, sk[p:p + L], self.text[q:q + L], autojunk=False)
                blocks = [b for b in sm.get_matching_blocks() if b.size]
                # keep the longest prefix chain where the matched fraction stays high
                matched, end_a, end_b, good = 0, 0, 0, (0, 0, 0, -1)
                for b in blocks:
                    if b.a - end_a > 6 or b.b - end_b > 6: break
                    matched += b.size; end_a, end_b = b.a + b.size, b.b + b.size
                    r = matched / max(end_a, end_b)
                    sc = matched - 3 * (max(end_a, end_b) - matched)
                    if r >= min_ratio and sc >= good[3] - 0: good = (end_a, end_b, matched, sc)
                if good[0] and (not best or good[3] > best[5]):   # score: matched letters, minus 3 per difference
                    best = (q, good[0], good[1], good[2], good[2] / max(good[0], good[1]), good[3])
            short_ok = best and best[1] >= 11 and best[4] >= 0.97   # short exact quote (words checked below)
            if best and (best[1] >= min_chars or short_ok):
                q, la, lb, m, r, _ = best
                i0, i1 = self.owner[q], self.owner[min(q + lb, len(self.text)) - 1]
                cov = lambda i: sum(1 for c in range(q, q + lb) if self.owner[c] == i)
                vlen = lambda i: self.owner.count(i) if False else self.vlen[i]
                while i1 > i0 and cov(i1) < max(12, 0.35 * vlen(i1)): i1 -= 1   # spill-over into the next verse
                while i0 < i1 and cov(i0) < max(12, 0.35 * vlen(i0)): i0 += 1
                kept = sum(1 for c in range(q, q + lb) if i0 <= self.owner[c] <= i1)
                lead = sum(1 for c in range(q, q + lb) if self.owner[c] < i0)
                a0 = p + int(lead * la / max(lb, 1)); a1 = p + int((lead + kept) * la / max(lb, 1))
                w0, w1 = wof[min(a0, len(sk) - 1)], wof[max(a0, min(a1, len(sk)) - 1)] + 1
                if best[1] < min_chars:  # short quote: at least 3 words, (nearly) all of them words of the verse
                    vw = set().union(*self.vwords[i0:i1 + 1]); ws = [skel(x) for x in words[w0:w1]]
                    if len(ws) < 3 or sum(x in vw for x in ws) < len(ws) - (1 if len(ws) >= 5 else 0): p += 1; continue
                out.append((w0, w1, i0, i1, r))
                p += la
            else: p += 1
        return out

    def label(self, i0, i1):
        (s0, a0), (s1, a1) = self.vs[i0], self.vs[i1]
        return f'{s0}:{a0}' + (f'-{a1}' if (s1, a1) != (s0, a0) and s1 == s0 else (f'–{s1}:{a1}' if s1 != s0 else ''))

    def translation(self, i0, i1, lang):
        return ' '.join(self.tr.get((lang, *self.vs[i]), '') for i in range(i0, i1 + 1))
