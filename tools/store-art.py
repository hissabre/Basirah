# Icônes et visuels des stores, générés depuis le logo doré (app/legacy/logo-gold.b64). Lancé par moi : python3 tools/store-art.py
import base64, io, math
from PIL import Image, ImageDraw, ImageFilter, ImageFont
raw = open('app/legacy/logo-gold.b64').read().strip(); raw = raw.split(',', 1)[1] if raw.startswith('data:') else raw
LOGO = Image.open(io.BytesIO(base64.b64decode(raw))).convert('RGBA')
_a = LOGO.split()[3].point(lambda v: 0 if v < 60 else v); LOGO.putalpha(_a)  # le fond du logo est très légèrement opaque : on l'efface
def bg(w, h):
    im = Image.new('RGB', (w, h)); px = im.load(); cx, cy, r = w / 2, h * 0.45, math.hypot(w, h) / 1.6
    for y in range(h):
        for x in range(w):
            t = min(1, math.hypot(x - cx, y - cy) / r); a = (26, 46, 36); b = (8, 14, 12)
            px[x, y] = tuple(int(a[i] * (1 - t) + b[i] * t) for i in range(3))
    return im
def put_logo(im, width, cy):
    lg = LOGO.resize((width, int(LOGO.height * width / LOGO.width)), Image.LANCZOS)
    m = width // 6  # marge : le halo déborde du logo (sinon un rectangle apparaît)
    pad = Image.new('L', (lg.width + 2 * m, lg.height + 2 * m), 0); pad.paste(lg.split()[3], (m, m))
    glow = pad.filter(ImageFilter.GaussianBlur(width / 18)); g = Image.new('RGBA', pad.size, (230, 195, 106, 0)); g.putalpha(glow.point(lambda v: int(v * 0.35)))
    x, y = (im.width - lg.width) // 2, int(cy - lg.height / 2)
    im.paste(g, (x - m, y - m), g); im.paste(lg, (x, y), lg)
def icon(size):
    im = bg(size, size); put_logo(im, int(size * 0.66), size * 0.52); return im
icon(1024).save('ios/Basirah/Assets.xcassets/AppIcon.appiconset/icon-1024.png')
icon(512).save('store/play-icon-512.png')
fg = bg(1024, 500); put_logo(fg, 420, 220)
d = ImageDraw.Draw(fg)
try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 34)
except Exception: f = ImageFont.load_default()
t = 'Suivez la récitation du Coran, verset par verset'; w = d.textlength(t, font=f); d.text(((1024 - w) / 2, 400), t, fill=(238, 243, 241), font=f)
fg.save('store/play-feature-graphic-1024x500.png')
print('ok')
