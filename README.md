# Save the Date – trouwwebsite

Countdown-website voor onze bruiloft op **30 september 2027**.

De envelop is opgebouwd uit het echte drukwerk (3D, Three.js): de groene envelop met de eigen
postzegel draait om, de klep met de S&P-sticker klapt open (de sticker blijft heel en gaat mee
met de klep), de voering met het kasteel wordt zichtbaar en het kaartje schuift eruit. Daarna
ligt het kaartje groot in beeld met de aftelklok eronder; tikken draait het kaartje om.

## Aanpassen
- **Namen en datum:** `js/config.js`
- **Timing en camera:** `js/main.js` (`T` en `AUTO_OPEN_DELAY` bovenaan)
- **Afbeeldingen:** `assets/` wordt gemaakt met `python3 tools/prepare_assets.py <map>` uit de
  foto's van het drukwerk (front.jpg, back.jpg, liner.jpg, seal.jpg, stamp.jpg). Scherpere
  originelen van de drukker geven een scherper kaartje.
- **Aftelklok en opmaak:** `style.css`

## Bekijken
Door de 3D-modules werkt het **niet** door `index.html` direct te openen; je hebt een
(lokale) webserver nodig:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Online zetten kan gratis via GitHub Pages (Settings → Pages → branch kiezen → map `/`).

Handig bij testen: `?t=2` zet de animatie stil op 2 seconden na het openen (`?t=-1` = dicht,
`&flip` = achterkant van het kaartje).

Three.js (MIT-licentie) staat in `vendor/three`.
