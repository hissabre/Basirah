"""Repair Arabic extracted from the islamland PDFs, whose fonts map some glyphs to the wrong letters:
ligature الله -> اهلل / هلل, lam-alef -> ال (reversed), heh -> و (final) or ى (initial/medial).
Each unknown word is replaced by the most frequent known word among the candidate repairs."""
import collections, itertools, re

AR_WORD = re.compile(r'[ء-يـ-ْٰ]+')
DIAC = re.compile(r'[ً-ْٰـ]')

def bare(w): return DIAC.sub('', w)

class Fixer:
    def __init__(self, clean_texts):
        self.freq = collections.Counter()
        for t in clean_texts:
            for w in AR_WORD.findall(t): self.freq[bare(w)] += 1

    def cands(self, w):
        out = {w}
        w2 = w.replace('اهلل', 'الله').replace('هلل', 'لله')
        out.add(w2)
        base = list(out)
        for b in base:
            # heh misread as ى (non-final) / و (final)
            idx_y = [i for i, c in enumerate(b) if c == 'ى' and i < len(b) - 1]
            idx_w = [len(b) - 1] if b.endswith('و') else []
            idx_l = [m.start() for m in re.finditer('ال', b)]  # reversed lam-alef
            pos = idx_y + idx_w + idx_l
            for r in range(1, min(4, len(pos)) + 1):
                for combo in itertools.combinations(pos, r):
                    s = list(b)
                    for i in combo:
                        if i in idx_l: s[i], s[i + 1] = 'ل', 'ا'
                        else: s[i] = 'ه'
                    out.add(''.join(s))
            # lam-alef variants with hamza: أل -> لأ, إل -> لإ, آل -> لآ
            for a in 'أإآ':
                if a + 'ل' in b: out.add(b.replace(a + 'ل', 'ل' + a))
        return out

    def fix_word(self, w):
        b = bare(w)
        if self.freq[b] >= 3: return w
        best = max(self.cands(b), key=lambda c: (self.freq[c], c == b))
        return best if self.freq[best] > self.freq[b] else w

    def fix(self, text):
        return AR_WORD.sub(lambda m: self.fix_word(m.group(0)), text)
