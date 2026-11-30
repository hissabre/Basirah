"""Arabic normalisation and alignment-based error rates (shared by the ASR and MT benchmarks)."""
import re, unicodedata

DIAC = re.compile(r'[ؐ-ًؚ-ٰٟۖ-ۭـ]')
REFS = re.compile(r'\[[^\]]{0,40}\]|\([^)]{0,30}:\s*\d+[^)]*\)|﴿|﴾|\{|\}')
NON = re.compile(r'[^ء-ي\s]')

def norm_ar(t: str) -> str:
    t = unicodedata.normalize('NFKC', t)
    t = REFS.sub(' ', t)
    t = DIAC.sub('', t)
    t = re.sub('[إأآٱ]', 'ا', t).replace('ى', 'ي').replace('ة', 'ه').replace('ؤ', 'و').replace('ئ', 'ي')
    t = NON.sub(' ', t)
    return re.sub(r'\s+', ' ', t).strip()

def words(t): return norm_ar(t).split()

def semiglobal(hyp, ref):
    """Edit distance of hyp against the best-matching contiguous span of ref (free start/end in ref).
    Returns (errors, ref_span_len, start, end)."""
    n, m = len(hyp), len(ref)
    if n == 0: return 0, 0, 0, 0
    prev = [0] * (m + 1)              # free start in ref
    pstart = list(range(m + 1))
    for i in range(1, n + 1):
        h = hyp[i - 1]
        cur = [i] + [0] * m; cst = [0] * (m + 1)
        for j in range(1, m + 1):
            sub = prev[j - 1] + (h != ref[j - 1]); ins = prev[j] + 1; dele = cur[j - 1] + 1
            if sub <= ins and sub <= dele: cur[j] = sub; cst[j] = pstart[j - 1]
            elif ins <= dele: cur[j] = ins; cst[j] = pstart[j]
            else: cur[j] = dele; cst[j] = cst[j - 1]
        prev, pstart = cur, cst
    j = min(range(m + 1), key=lambda j: prev[j])
    return prev[j], j - pstart[j], pstart[j], j

def wer_vs_ref(hyp_text, ref_text):
    h, r = words(hyp_text), words(ref_text)
    e, span, s, t = semiglobal(h, r)
    return {'errors': e, 'ref_words': span, 'hyp_words': len(h), 'wer': e / max(span, 1), 'ref_span': ' '.join(r[s:t])}

def cer_vs_span(hyp_text, ref_span):
    h = norm_ar(hyp_text).replace(' ', ''); r = ref_span.replace(' ', '')
    # plain Levenshtein on characters (span already aligned)
    prev = list(range(len(r) + 1))
    for i, a in enumerate(h, 1):
        cur = [i]
        for j, b in enumerate(r, 1): cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a != b)))
        prev = cur
    return prev[-1] / max(len(r), 1)
