"""Maakt de website-afbeeldingen (assets/) uit de foto's van het drukwerk.

Gebruik:  python3 tools/prepare_assets.py <map-met-bronfoto's>
Verwacht: front.jpg, back.jpg, liner.jpg, seal.jpg, stamp.jpg
Schrijft ook assets/shapes.json (vormen van klep, voering en envelopzak).
"""
import json, math, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageChops

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "src")
OUT = Path(__file__).resolve().parent.parent / "assets"
OUT.mkdir(exist_ok=True)

# ---------- kaartje voor- en achterkant (randen met afgeronde hoeken eraf) ----------
front = Image.open(SRC / "front.jpg").convert("RGB").crop((20, 13, 848, 568))
back = Image.open(SRC / "back.jpg").convert("RGB").crop((13, 17, 847, 573))
size = (1240, 832)
front.resize(size, Image.LANCZOS).save(OUT / "card-front.jpg", quality=90)
back.resize(size, Image.LANCZOS).save(OUT / "card-back.jpg", quality=90)

# ---------- voering ----------
# Coördinaten in pixels van liner.jpg. Envelop-breedte = x 15..985 (970 px),
# vouwlijn op y=489, onderkant y=1138. Alles is gespiegeld rond x=499.5.
liner = Image.open(SRC / "liner.jpg").convert("RGB")
X0, X1, HINGE, BOTTOM, MID = 15, 985, 489, 1138, 499.5
PX = X1 - X0  # 970

left_curve = [(15, 489), (40, 492), (52, 496), (70, 502), (82, 508), (100, 518), (112, 526),
              (124, 534), (136, 544), (148, 554), (160, 567), (172, 579), (184, 591), (196, 604),
              (208, 616), (220, 628), (232, 640), (274, 683), (286, 696), (322, 733), (352, 765),
              (367, 781)]
right_curve = [(2 * MID - x, y) for x, y in reversed(left_curve)]
hole = left_curve + right_curve  # van linksboven, omlaag, onderlangs, rechtsomhoog


def offset_poly(pts, d):
    """Verschuif een open lijn d px naar 'binnen' (positief = naar het gat, hier omhoog/midden)."""
    out = []
    for i, (x, y) in enumerate(pts):
        a = pts[max(i - 1, 0)]; b = pts[min(i + 1, len(pts) - 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        l = math.hypot(tx, ty) or 1
        nx, ny = ty / l, -tx / l  # links van de looprichting = binnenkant van het gat
        out.append((x + nx * d, y + ny * d))
    return out

# zakrand ligt 3 px binnen de stippellijn, zodat de stippels verdwijnen
pocket_edge = offset_poly(hole, 3.0)
pocket_edge[0] = (X0, HINGE); pocket_edge[-1] = (X1, HINGE)

# voering-achterwand met zachte schaduw langs de zakrand
body = liner.crop((X0, HINGE + 2, X1, BOTTOM)).resize((PX, BOTTOM - HINGE), Image.LANCZOS)
mask = Image.new("L", body.size, 0)
ImageDraw.Draw(mask).polygon([(x - X0, y - HINGE) for x, y in
                              [(X0, BOTTOM + 40)] + pocket_edge + [(X1, BOTTOM + 40)]], fill=255)
shadow = mask.filter(ImageFilter.GaussianBlur(14))
shadow = ImageChops.offset(shadow, -2, -5)
dark = Image.new("RGB", body.size, (40, 46, 30))
body = Image.composite(dark, body, shadow.point(lambda v: int(v * 0.45)))
body.save(OUT / "liner-body.jpg", quality=90)

# voering op de klep: driehoek met afgeronde punt (punt op 503,9; randen 45 graden)
TIP_Y, R_TIP = 9, 30
flap_h = HINGE - TIP_Y
def liner_flap_poly(steps=12):
    # rechte randen van (X0,HINGE) naar de punt, met een afgeronde punt
    apex = (MID, TIP_Y - R_TIP * (math.sqrt(2) - 1))  # waar de rechte lijnen elkaar zouden raken
    cy = apex[1] + R_TIP * math.sqrt(2)
    pts = [(X0, HINGE)]
    for i in range(steps + 1):
        a = math.radians(225 + 90 * i / steps)  # van linksboven naar rechtsboven
        pts.append((MID + R_TIP * math.cos(a), cy + R_TIP * math.sin(a)))
    pts.append((X1, HINGE))
    return pts
lf = liner_flap_poly()

# ---------- envelopklep (binnenkant): groen met de voering erop ----------
GREEN_IN = (104, 118, 86)
M = 16  # groene rand rond de voering (px)
FLAP_D = flap_h + M  # diepte klep in px
def env_flap_poly(steps=14):
    r = R_TIP + M * 0.6
    tip_y = TIP_Y - M
    apex_y = tip_y - r * (math.sqrt(2) - 1)
    cy = apex_y + r * math.sqrt(2)
    bevel = M * math.sqrt(2)
    pts = [(X0, HINGE), (X0, HINGE - bevel)]
    for i in range(steps + 1):
        a = math.radians(225 + 90 * i / steps)
        pts.append((MID + r * math.cos(a), cy + r * math.sin(a)))
    pts += [(X1, HINGE - bevel), (X1, HINGE)]
    return pts
ef = env_flap_poly()
top = int(min(y for _, y in ef)) - 2
fw, fh = PX, HINGE - top
flap_img = Image.new("RGB", (fw, fh), GREEN_IN)
fmask = Image.new("L", liner.size, 0)
ImageDraw.Draw(fmask).polygon(lf, fill=255)
fmask = fmask.filter(ImageFilter.GaussianBlur(0.7))
canvas = Image.new("RGB", liner.size, GREEN_IN)
# vouwlijn-stippels (y 487-490) weghalen door de rij erboven door te trekken
clean = liner.copy()
clean.paste(liner.crop((0, 483, liner.width, 486)).resize((liner.width, 8)), (0, 485))
canvas.paste(clean, (0, 0), fmask)
pad = 40
big = Image.new("RGB", (liner.width, liner.height + pad), GREEN_IN)
big.paste(canvas, (0, pad))
canvas = big
# zachte rand: voering iets donkerder langs de rand (papier dikte)
flap_img = canvas.crop((X0, top + pad, X1, HINGE + pad))
flap_img.save(OUT / "flap-inner.jpg", quality=90)

# ---------- sluitsticker (cirkel) ----------
seal = Image.open(SRC / "seal.jpg").convert("RGB")
cx, cy, r = 445, 452.5, 423
seal = seal.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r))).resize((768, 768), Image.LANCZOS)
sm = Image.new("L", (768 * 4, 768 * 4), 0)
ImageDraw.Draw(sm).ellipse((0, 0, 768 * 4 - 1, 768 * 4 - 1), fill=255)
seal.putalpha(sm.resize((768, 768), Image.LANCZOS))
seal.save(OUT / "seal.png", optimize=True)

# ---------- postzegel (wit rondom de tandjes transparant) ----------
stamp = Image.open(SRC / "stamp.jpg").convert("RGB")
w, h = stamp.size
gray = stamp.convert("L")
fill = gray.point(lambda v: 255 if v > 238 else 0)  # wit = 255
ImageDraw.floodfill(fill, (2, 2), 128)
alpha = fill.point(lambda v: 0 if v == 128 else 255).filter(ImageFilter.GaussianBlur(0.8))
stamp.putalpha(alpha)
bb = alpha.getbbox()
stamp = stamp.crop(bb)
stamp = stamp.resize((int(stamp.width * 0.6), int(stamp.height * 0.6)), Image.LANCZOS)
stamp.save(OUT / "stamp.png", optimize=True)

# ---------- vormen naar JSON, in envelop-eenheden (breedte = 1, y omhoog, 0 = vouwlijn) ----------
def u(pts):
    return [[round((x - X0) / PX - 0.5, 5), round((HINGE - y) / PX, 5)] for x, y in pts]
shapes = {
    "bodyH": round((BOTTOM - HINGE) / PX, 5),
    "flapInnerTop": round((HINGE - top) / PX, 5),
    "flap": u(ef),
    "pocketEdge": u(pocket_edge),
    "stampAspect": round(stamp.width / stamp.height, 5),
}
(OUT / "shapes.json").write_text(json.dumps(shapes))
print(json.dumps({k: (v if not isinstance(v, list) else len(v)) for k, v in shapes.items()}))
