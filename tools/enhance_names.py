"""Maakt de gouden namen "Saphira & Pascal" op de achterkant van het kaartje beter leesbaar.

Gebruik (na prepare_assets.py):
  python3 tools/enhance_names.py assets/card-back.jpg assets/card-back.jpg 3.5 0.8 1 150
Zoekt de dunne gouden lijntjes van de letters in de lucht (zwarte top-hat), haalt
losse wolkrandjes weg en kleurt de letters dieper goud. Vereist numpy, Pillow en scipy.
Argumenten: invoer uitvoer drempel sterkte dikte(oneven, 1=geen) min-grootte
"""
import sys, numpy as np
from PIL import Image, ImageFilter
im = Image.open(sys.argv[1]).convert('RGB')
a = np.asarray(im).astype(np.float32)
Limg = im.convert('L')
L = np.asarray(Limg).astype(np.float32)
# zwarte top-hat: dunne donkere lijnen (de gouden letters), geen brede wolkranden
closed = np.asarray(Limg.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))).astype(np.float32)
th = closed - L
thr, amt, grow = float(sys.argv[3]), float(sys.argv[4]), int(sys.argv[5])
s = np.clip((th - thr) / 9.0, 0, 1) ** 0.8
m = np.zeros_like(L); m[45:318, 65:1100] = 1
mf = np.asarray(Image.fromarray((m*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(12))).astype(np.float32)/255
# alleen boven de boomgrens/hemel: helderheid van de omgeving hoog
bright = np.clip((closed - 170) / 30, 0, 1)
s = s * mf * bright
s[200:, 940:] = 0      # boom rechtsonder
s[262:, :] *= 0
s[198:262, 0:205] = 0   # wolkrand onder 'Saphira'
s[50:102, 850:1012] = 0  # wolkrand rechtsboven
s[168:205, 1068:1100] = 0  # stip achter 'l'        # boomgrens onderaan (staartjes van S en P vallen erboven)
from scipy import ndimage
lab, n = ndimage.label(s > 0.15, structure=np.ones((3, 3)))
sizes = ndimage.sum(np.ones_like(s), lab, range(1, n + 1))
keep = np.zeros(n + 1, bool); keep[1:] = sizes >= int(sys.argv[6])
s = s * keep[lab]
si = Image.fromarray((s*255).astype(np.uint8))
if grow > 1: si = si.filter(ImageFilter.MaxFilter(grow))
s = np.asarray(si.filter(ImageFilter.GaussianBlur(0.9))).astype(np.float32)/255
alpha = (s * amt)[..., None]
gold = np.array([140, 98, 34], np.float32)
out = a * (1 - alpha) + gold * alpha
Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=92)
