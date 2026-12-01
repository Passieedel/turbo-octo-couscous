# Save the Date – trouwwebsite

Countdown-website voor onze bruiloft op **30 september 2027**.

De envelop (3D, Three.js) vult het hele scherm en gaat na een halve seconde vanzelf open:
het lakzegel breekt, de klep vouwt open, het kaartje schuift eruit en vult het scherm,
en daarna verschijnt de aftelklok op het kaartje.

## Aanpassen
- **Namen, initialen, datum en tekst:** `js/config.js`
- **3D-scène (licht, kleuren, timing):** `js/main.js` (`T` en `AUTO_OPEN_DELAY` bovenaan)
- **Aftelklok en opmaak:** `style.css`

## Bekijken
Door de 3D-modules werkt het **niet** door `index.html` direct te openen; je hebt een
(lokale) webserver nodig:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Online zetten kan gratis via GitHub Pages (Settings → Pages → branch kiezen → map `/`).

Handig bij testen: `?t=2` zet de animatie stil op 2 seconden na het openen (`?t=-1` = dicht).

Three.js (MIT-licentie) staat in `vendor/three`.
