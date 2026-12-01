# Save the Date – trouwwebsite

Countdown-website voor onze bruiloft op **30 september 2027**.

Bij het openen ligt er een envelop met lakzegel op tafel (3D, Three.js). De klep gaat open,
het kaartje schuift eruit en komt naar je toe, en daaronder verschijnt de aftelklok.

## Aanpassen
- **Namen, initialen, datum en tekst:** `js/config.js`
- **3D-scène (licht, kleuren, timing):** `js/main.js`
- **Aftelklok en opmaak:** `style.css`

## Bekijken
Door de 3D-modules werkt het **niet** door `index.html` direct te openen; je hebt een
(lokale) webserver nodig:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Online zetten kan gratis via GitHub Pages (Settings → Pages → branch kiezen → map `/`).

Handig bij testen: `?t=3.5` zet de animatie stil op 3,5 seconden.

Three.js (MIT-licentie) staat in `vendor/three`.
