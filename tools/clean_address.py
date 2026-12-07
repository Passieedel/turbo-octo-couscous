"""Haalt de rode snijlijn uit de foto van de adressticker.

Gebruik: python3 tools/clean_address.py <foto.jpg> <uit.png>
De rode lijn (x 494..512) is een kleurfilter over de print: per kolom wordt die
filter gemeten op de lege achtergrond onderaan en eruit gedeeld; letters in de
band krijgen de groene inktkleur terug. Daarna 4x opschalen met Real-ESRGAN,
verkleinen naar 1600 px breed, afgeronde hoeken en opslaan als assets/address.webp.
"""
import sys
import numpy as np
from PIL import Image

a = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(np.float32)
x0, x1 = 494, 512
ref = a[425:452]
bg = np.concatenate([ref[:, x0 - 8:x0], ref[:, x1:x1 + 8]], 1).reshape(-1, 3).mean(0)
T = np.clip(np.median(ref[:, x0:x1], 0) / bg, 0.2, 1.0)
band = np.clip(a[:, x0:x1] / T[None], 0, 255)
ink = np.array([52, 92, 64], np.float32)
L = band.mean(2, keepdims=True)
w = np.clip((bg.mean() - L) / (bg.mean() - ink.mean()), 0, 1)
a[:, x0:x1] = bg * (1 - w) + ink * w
Image.fromarray(a.astype(np.uint8)).crop((11, 17, 970, 458)).save(sys.argv[2])
