import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { CONFIG } from "./config.js";

// ==========================================================
// Instellingen animatie (seconden na het tikken)
// ==========================================================
const T = {
  crack: [0, 0.4],      // lakzegel breekt
  flap: [0.25, 1.5],    // klep vouwt open
  slide: [1.3, 2.6],    // kaartje schuift omhoog
  reveal: [2.5, 3.8],   // envelop zakt weg, kaartje vult het scherm
  countdown: 3.6,       // aftelklok verschijnt
};
const FOV = 30;
const AUTO_OPEN_DELAY = 500; // ms na het laden

const params = new URLSearchParams(location.search);
const FIXED_T = params.has("t") ? parseFloat(params.get("t")) : null; // testen: ?t=2.0
const isMobile = matchMedia("(pointer: coarse)").matches;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ==========================================================
// Hulpfuncties
// ==========================================================
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const seg = (t, [a, b]) => clamp01((t - a) / (b - a));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const lerp = (a, b, t) => a + (b - a) * t;

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.round(w); c.height = Math.round(h);
  return [c, c.getContext("2d", { willReadFrequently: true })];
}

function addNoise(ctx, amount, seed = 1) {
  const { width: w, height: h } = ctx.canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const r = rng(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

// papiervezels
function addFibers(ctx, density, seed = 3, alpha = 0.06) {
  const { width: w, height: h } = ctx.canvas;
  const r = rng(seed);
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0, n = (w * h) / density; i < n; i++) {
    const x = r() * w, y = r() * h, len = 4 + r() * 14, a = r() * Math.PI * 2;
    ctx.strokeStyle = r() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a + 0.6) * len * 0.5, y + Math.sin(a + 0.6) * len * 0.5,
                         x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.restore();
}

function paperBump(w, h, seed) {
  const [c, ctx] = makeCanvas(w, h);
  ctx.fillStyle = "rgb(128,128,128)";
  ctx.fillRect(0, 0, c.width, c.height);
  addNoise(ctx, 34, seed);
  addFibers(ctx, 220, seed + 1, 0.12);
  return [c, ctx];
}

let maxAniso = 8;
function toTex(canvas, srgb = false) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

function remapUV(geom, fn) {
  const pos = geom.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = fn(pos.getX(i), pos.getY(i));
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

// voering met blaadjes en gouden stipjes
function drawLiner(ctx, scale) {
  const { width: w, height: h } = ctx.canvas;
  ctx.fillStyle = "#efe6d5";
  ctx.fillRect(0, 0, w, h);
  const step = 56 * scale;
  const r = rng(11);
  let row = 0;
  for (let y = -step; y < h + step; y += step, row++) {
    for (let x = -step; x < w + step; x += step) {
      const cx = x + (row % 2) * step * 0.5 + (r() - 0.5) * 6 * scale;
      const cy = y + (r() - 0.5) * 6 * scale;
      for (const [dx, dy, rot] of [[-8, -6, -0.7], [10, 8, 0.8]]) {
        ctx.save();
        ctx.translate(cx + dx * scale, cy + dy * scale);
        ctx.rotate(rot + (r() - 0.5) * 0.3);
        ctx.fillStyle = "rgba(150,168,138,.85)";
        ctx.beginPath(); ctx.ellipse(0, 0, 11 * scale, 4.4 * scale, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(110,128,100,.6)";
        ctx.lineWidth = 0.8 * scale;
        ctx.beginPath(); ctx.moveTo(-9 * scale, 0); ctx.lineTo(9 * scale, 0); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = "#c3a05c";
      ctx.beginPath(); ctx.arc(cx + 22 * scale, cy - 16 * scale, 2.4 * scale, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// ==========================================================
// Renderer, licht en tafel
// ==========================================================
const canvasEl = document.getElementById("scene");
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: "high-performance" });
} catch (e) {
  document.body.classList.add("no-webgl");
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 2 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#cfc7ba");
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;

const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);
const TAN = Math.tan(THREE.MathUtils.degToRad(FOV / 2));

// zacht raamlicht van linksboven
const sun = new THREE.DirectionalLight("#fff5e8", 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 9;
sun.shadow.blurSamples = 20;
sun.shadow.bias = -0.0004;
sun.shadow.intensity = 0.75;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight("#f6f4ef", "#a9a194", 0.35));

// linnen tafelkleed (alleen zichtbaar als de envelop wegzakt)
(function table() {
  const S = 1024;
  const [b, bx] = makeCanvas(S, S);
  bx.fillStyle = "rgb(128,128,128)"; bx.fillRect(0, 0, S, S);
  const r = rng(5);
  for (let y = 0; y < S; y += 2) {
    const v = 100 + r() * 70;
    bx.fillStyle = `rgba(${v},${v},${v},.55)`; bx.fillRect(0, y, S, 1);
  }
  for (let x = 0; x < S; x += 2) {
    const v = 100 + r() * 70;
    bx.fillStyle = `rgba(${v},${v},${v},.45)`; bx.fillRect(x, 0, 1, S);
  }
  addNoise(bx, 26, 9);
  const [c, cx] = makeCanvas(S, S);
  cx.fillStyle = "#d3ccc0"; cx.fillRect(0, 0, S, S);
  cx.globalCompositeOperation = "overlay"; cx.globalAlpha = 0.35; cx.drawImage(b, 0, 0);
  const map = toTex(c, true), bump = toTex(b);
  for (const t of [map, bump]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 8); }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.2, roughness: 0.95 })
  );
  mesh.position.z = -0.03;
  mesh.receiveShadow = true;
  scene.add(mesh);
})();

// ==========================================================
// Envelop + kaartje (afmetingen volgen de schermverhouding)
// ==========================================================
let D;                 // huidige afmetingen
let env, flap, sealTop, sealBottom, card;
const disposables = [];

function track(...things) { disposables.push(...things); return things[0]; }

function dimsFor(aspect) {
  const H = 2, W = H * aspect;
  const R = Math.min(W, H) * 0.11;
  const FLAP_D = H * 0.5;
  return {
    aspect, W, H, R, FLAP_D,
    CW: W * 0.92, CH: H * 0.92, CT: 0.008,
    PIVOT_Z: 0.0095, CARD_Z: 0.0088,
    SEAL_Y: H / 2 - FLAP_D + R * 0.35,
    V_Y: H / 2 - FLAP_D + H * 0.1,     // punt van de V-opening
    B_Y: H / 2 - FLAP_D - H * 0.08,    // punt van de onderflap
    CARD_Y: -H * 0.03,
    SLIDE: H * 0.92 * 0.62,
  };
}

function texSize(W, H, max = 2048) {
  const k = max / Math.max(W, H);
  return [Math.round(W * k), Math.round(H * k)];
}

function pocketTextures() {
  const { W, H, V_Y, B_Y } = D;
  const [w, h] = texSize(W, H, 1600);
  const px = (x) => (x / W + 0.5) * w;
  const py = (y) => (H / 2 - y) / H * h;
  const [c, ctx] = makeCanvas(w, h);
  let g = ctx.createLinearGradient(0, 0, w / 2, 0);
  g.addColorStop(0, "#a0af95"); g.addColorStop(1, "#b2bfa8");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w / 2 + 1, h);
  g = ctx.createLinearGradient(w, 0, w / 2, 0);
  g.addColorStop(0, "#94a389"); g.addColorStop(1, "#aab79f");
  ctx.fillStyle = g; ctx.fillRect(w / 2, 0, w / 2, h);
  ctx.strokeStyle = "rgba(40,50,35,.25)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(w / 2, py(V_Y)); ctx.lineTo(w / 2, py(B_Y)); ctx.stroke();

  const tipW = W * 0.035;
  const bottomFlap = (x) => {
    x.beginPath();
    x.moveTo(-4, h + 4);
    x.lineTo(px(-tipW), py(B_Y) + h * 0.02);
    x.quadraticCurveTo(w / 2, py(B_Y) - h * 0.012, px(tipW), py(B_Y) + h * 0.02);
    x.lineTo(w + 4, h + 4);
    x.closePath();
  };
  ctx.save();
  ctx.shadowColor = "rgba(25,35,20,.5)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = -2;
  g = ctx.createLinearGradient(0, py(B_Y), 0, h);
  g.addColorStop(0, "#b9c6ae"); g.addColorStop(1, "#a4b399");
  ctx.fillStyle = g; bottomFlap(ctx); ctx.fill();
  ctx.restore();
  bottomFlap(ctx); ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,.16)"; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
  addNoise(ctx, 9, 21);
  addFibers(ctx, 600, 22, 0.035);

  const [b, bx] = paperBump(w, h, 31);
  bx.save(); bx.filter = "blur(3px)"; bottomFlap(bx);
  bx.strokeStyle = "rgb(230,230,230)"; bx.lineWidth = 6; bx.stroke(); bx.restore();
  bx.save(); bx.filter = "blur(4px)"; bx.strokeStyle = "rgb(200,200,200)"; bx.lineWidth = 10;
  bx.strokeRect(0, 0, w, h); bx.restore();
  return { map: track(toTex(c, true)), bump: track(toTex(b)) };
}

function backTexture() {
  const { W, H } = D;
  const [w, h] = texSize(W, H, 1600);
  const [c, ctx] = makeCanvas(w, h);
  drawLiner(ctx, w / W / 500);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "rgba(30,35,22,0.05)");
  g.addColorStop(0.5, "rgba(30,35,22,0.25)");
  g.addColorStop(1, "rgba(30,35,22,0.5)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  addNoise(ctx, 8, 41);
  return track(toTex(c, true));
}

function flapTextures() {
  const { W, FLAP_D } = D;
  const [w, h] = texSize(W, FLAP_D, 1600);
  const [o, ox] = makeCanvas(w, h);
  const g = ox.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#9fae94"); g.addColorStop(1, "#b4c1a9");
  ox.fillStyle = g; ox.fillRect(0, 0, w, h);
  addNoise(ox, 9, 51);
  addFibers(ox, 600, 52, 0.035);

  const [l, lx] = makeCanvas(w, h);
  lx.fillStyle = "#b0bea5"; lx.fillRect(0, 0, w, h);
  lx.save();
  lx.beginPath();
  lx.moveTo(w * 0.035, 0); lx.lineTo(w * 0.965, 0);
  lx.lineTo(w * 0.53, h * 0.9);
  lx.quadraticCurveTo(w * 0.5, h * 0.95, w * 0.47, h * 0.9);
  lx.closePath(); lx.clip();
  drawLiner(lx, w / W / 500);
  lx.restore();
  addNoise(lx, 8, 53);
  const [b] = paperBump(w, h, 54);
  return { outer: track(toTex(o, true)), liner: track(toTex(l, true)), bump: track(toTex(b)) };
}

function sealBumpTexture() {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = "rgb(150,150,150)"; ctx.fillRect(0, 0, S, S);
  addNoise(ctx, 18, 71);
  ctx.filter = "blur(2px)";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = "rgb(70,70,70)";
  ctx.font = '400 150px "Great Vibes"';
  ctx.fillText(CONFIG.initials, S / 2, S / 2 + 12);
  ctx.strokeStyle = "rgb(80,80,80)"; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S * 0.29, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.save();
    ctx.translate(S / 2 + Math.cos(a) * S * 0.255, S / 2 + Math.sin(a) * S * 0.255);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath(); ctx.ellipse(0, 0, 9, 3.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  return track(toTex(c));
}

// Kaartje: plekken als fractie van de hoogte (de aftelklok komt eronder in HTML)
function cardLayout(w, h) {
  const portrait = h > w * 1.15;
  const s = Math.min(w, h * 0.8);
  return portrait
    ? { portrait, s, kicker: 0.15, names: [0.255, 0.335, 0.425], divider: 0.48, date: 0.545, note: 0.595, cd: [0.65, 0.92] }
    : { portrait, s, kicker: 0.16, names: [0.33], divider: 0.405, date: 0.49, note: 0.555, cd: [0.62, 0.92] };
}

async function cardTextures() {
  const { CW, CH } = D;
  const [w, h] = texSize(CW, CH, 2048);
  const L = cardLayout(w, h);
  const styles = {
    color: { paper: "#f5f2eb", foil: "#b8995c", ink: "#2c382a" },
    orm:   { paper: "rgb(0,232,0)", foil: "rgb(0,95,255)", ink: "rgb(0,200,0)" },
    bump:  { paper: "rgb(128,128,128)", foil: "rgb(92,92,92)", ink: "rgb(100,100,100)" },
  };

  const draw = (ctx, st) => {
    const cx = w / 2, s = L.s;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const m = Math.min(w, h) * 0.045;
    ctx.strokeStyle = st.foil;
    ctx.lineWidth = s * 0.0028; ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
    ctx.lineWidth = s * 0.0011; ctx.strokeRect(m * 1.3, m * 1.3, w - 2.6 * m, h - 2.6 * m);

    ctx.fillStyle = st.foil;
    ctx.font = `600 ${s * 0.036}px "Cormorant Garamond"`;
    ctx.letterSpacing = `${s * 0.014}px`;
    ctx.fillText("SAVE THE DATE", cx + s * 0.007, h * L.kicker);
    ctx.letterSpacing = "0px";

    // namen
    if (L.portrait) {
      const lines = [[CONFIG.name1, st.ink], ["&", st.foil], [CONFIG.name2, st.ink]];
      let size = s * 0.19;
      ctx.font = `400 ${size}px "Great Vibes"`;
      const widest = Math.max(...lines.map(([t]) => ctx.measureText(t).width));
      if (widest > w * 0.8) size *= (w * 0.8) / widest;
      lines.forEach(([t, col], i) => {
        ctx.font = `400 ${i === 1 ? size * 0.75 : size}px "Great Vibes"`;
        ctx.fillStyle = col;
        ctx.fillText(t, cx, h * L.names[i]);
      });
    } else {
      const parts = [CONFIG.name1, " & ", CONFIG.name2];
      let size = s * 0.15, widths;
      do {
        ctx.font = `400 ${size}px "Great Vibes"`;
        widths = parts.map((p) => ctx.measureText(p).width);
        size *= 0.96;
      } while (widths.reduce((a, b) => a + b) > w * 0.8);
      let x = cx - widths.reduce((a, b) => a + b) / 2;
      ctx.textAlign = "left";
      parts.forEach((p, i) => { ctx.fillStyle = i === 1 ? st.foil : st.ink; ctx.fillText(p, x, h * L.names[0]); x += widths[i]; });
      ctx.textAlign = "center";
    }

    // scheidingslijn met sterretje
    const dy = h * L.divider;
    ctx.strokeStyle = st.foil; ctx.lineWidth = s * 0.0016;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.17, dy); ctx.lineTo(cx - s * 0.025, dy);
    ctx.moveTo(cx + s * 0.025, dy); ctx.lineTo(cx + s * 0.17, dy);
    ctx.stroke();
    ctx.fillStyle = st.foil;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2, rr = (i % 2 ? 0.0045 : 0.013) * s;
      ctx.lineTo(cx + Math.cos(a) * rr, dy + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = st.ink;
    ctx.font = `500 ${s * 0.07}px "Cormorant Garamond"`;
    ctx.letterSpacing = `${s * 0.01}px`;
    ctx.fillText(CONFIG.dateText, cx + s * 0.005, h * L.date);
    ctx.font = `italic 400 ${s * 0.038}px "Cormorant Garamond"`;
    ctx.letterSpacing = "1px";
    ctx.globalAlpha = 0.85;
    ctx.fillText(CONFIG.note, cx, h * L.note);
    ctx.globalAlpha = 1;
    ctx.letterSpacing = "0px";
  };

  const [c, cctx] = makeCanvas(w, h);
  cctx.fillStyle = styles.color.paper; cctx.fillRect(0, 0, w, h);
  addNoise(cctx, 7, 61);
  addFibers(cctx, 400, 62, 0.03);
  draw(cctx, styles.color);

  const [o, octx] = makeCanvas(w, h);
  octx.fillStyle = styles.orm.paper; octx.fillRect(0, 0, w, h);
  draw(octx, styles.orm);

  const [b, bctx] = paperBump(w, h, 63);
  bctx.filter = "blur(1.6px)";
  draw(bctx, styles.bump);

  const [k, kctx] = makeCanvas(1024, 1024);
  kctx.fillStyle = styles.color.paper; kctx.fillRect(0, 0, 1024, 1024);
  addNoise(kctx, 7, 64);

  return {
    layout: L,
    map: track(toTex(c, true)), orm: track(toTex(o)), bump: track(toTex(b)), back: track(toTex(k, true)),
  };
}

async function build() {
  // opruimen van een vorige opbouw (bij draaien van het scherm)
  if (env) { scene.remove(env, card); }
  disposables.splice(0).forEach((d) => d.dispose && d.dispose());

  D = dimsFor(innerWidth / innerHeight);
  const { W, H, R, FLAP_D, PIVOT_Z, V_Y, SEAL_Y } = D;

  env = new THREE.Group();
  scene.add(env);

  const sageMat = track(new THREE.MeshStandardMaterial({ color: "#a3b298", roughness: 0.9 }));

  // achterwand met voering
  const back = new THREE.Mesh(
    track(new THREE.BoxGeometry(W, H, 0.004)),
    [sageMat, sageMat, sageMat, sageMat,
     track(new THREE.MeshStandardMaterial({ map: backTexture(), roughness: 0.92 })), sageMat]
  );
  back.position.z = 0.002;
  back.castShadow = back.receiveShadow = true;
  env.add(back);

  // voorkant met V-opening
  const pt = pocketTextures();
  const ps = new THREE.Shape();
  ps.moveTo(-W / 2, -H / 2); ps.lineTo(W / 2, -H / 2); ps.lineTo(W / 2, H / 2);
  ps.lineTo(W * 0.03, V_Y + H * 0.012);
  ps.quadraticCurveTo(0, V_Y - H * 0.006, -W * 0.03, V_Y + H * 0.012);
  ps.lineTo(-W / 2, H / 2); ps.closePath();
  const pg = track(new THREE.ShapeGeometry(ps, 24));
  remapUV(pg, (x, y) => [x / W + 0.5, y / H + 0.5]);
  const pocket = new THREE.Mesh(pg, track(new THREE.MeshStandardMaterial({
    map: pt.map, bumpMap: pt.bump, bumpScale: 0.9, roughness: 0.88,
  })));
  pocket.position.z = 0.014;
  pocket.castShadow = pocket.receiveShadow = true;
  env.add(pocket);

  // bovenklep
  const ft = flapTextures();
  const fs = new THREE.Shape();
  fs.moveTo(-W / 2, 0); fs.lineTo(W / 2, 0);
  fs.lineTo(W * 0.045, -FLAP_D + H * 0.035);
  fs.quadraticCurveTo(0, -FLAP_D - H * 0.003, -W * 0.045, -FLAP_D + H * 0.035);
  fs.closePath();
  const fg = track(new THREE.ShapeGeometry(fs, 24));
  remapUV(fg, (x, y) => [x / W + 0.5, 1 + y / FLAP_D]);
  flap = new THREE.Group();
  flap.position.set(0, H / 2, PIVOT_Z);
  env.add(flap);
  const outer = new THREE.Mesh(fg, track(new THREE.MeshStandardMaterial({
    map: ft.outer, bumpMap: ft.bump, bumpScale: 0.8, roughness: 0.88,
  })));
  outer.position.z = 0.0075;
  const inner = new THREE.Mesh(fg, track(new THREE.MeshStandardMaterial({ map: ft.liner, roughness: 0.9 })));
  inner.rotation.y = Math.PI;
  inner.position.z = 0.007;
  for (const m of [outer, inner]) { m.castShadow = m.receiveShadow = true; flap.add(m); }

  // lakzegel
  const sealMat = track(new THREE.MeshPhysicalMaterial({
    color: "#6f1222", roughness: 0.32, clearcoat: 0.55, clearcoatRoughness: 0.32,
    bumpMap: sealBumpTexture(), bumpScale: 2.2, side: THREE.DoubleSide,
  }));
  const k = R / 0.15;
  const sealHalf = (phiStart) => {
    const pts = [
      [0.0, 0.022], [0.06, 0.0222], [0.088, 0.0228], [0.097, 0.03], [0.108, 0.032],
      [0.122, 0.028], [0.136, 0.02], [0.146, 0.011], [0.151, 0.004], [0.148, 0.0],
    ].map(([r, hh]) => new THREE.Vector2(r * k, hh * k));
    const g = track(new THREE.LatheGeometry(pts, 40, phiStart, Math.PI));
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), rr = Math.hypot(x, z) / k;
      if (rr > 0.11) {
        const a = Math.atan2(x, z);
        const n = Math.sin(3 * a + 1) * 0.5 + Math.sin(7 * a + 2) * 0.3 + Math.sin(13 * a) * 0.2;
        const f = 1 + 0.07 * n * ((rr - 0.11) / 0.04);
        p.setX(i, x * f); p.setZ(i, z * f);
      }
    }
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    remapUV(g, (x, y) => [x / (2 * R) + 0.5, y / (2 * R) + 0.5]);
    const m = new THREE.Mesh(g, sealMat);
    m.castShadow = true;
    return m;
  };
  sealTop = sealHalf(Math.PI / 2);
  sealTop.position.set(0, SEAL_Y - H / 2, 0.008);
  flap.add(sealTop);
  sealBottom = sealHalf(-Math.PI / 2);
  sealBottom.position.set(0, SEAL_Y, PIVOT_Z + 0.008);
  env.add(sealBottom);

  // kaartje
  const ct = await cardTextures();
  D.cardLayout = ct.layout;
  const edge = track(new THREE.MeshStandardMaterial({ color: "#efe9dc", roughness: 0.9 }));
  const front = track(new THREE.MeshStandardMaterial({
    map: ct.map, roughnessMap: ct.orm, roughness: 1, metalnessMap: ct.orm, metalness: 1,
    bumpMap: ct.bump, bumpScale: 1.6,
  }));
  const backMat = track(new THREE.MeshStandardMaterial({ map: ct.back, roughness: 0.92 }));
  card = new THREE.Mesh(track(new THREE.BoxGeometry(D.CW, D.CH, D.CT)), [edge, edge, edge, edge, front, backMat]);
  card.castShadow = card.receiveShadow = true;
  scene.add(card);

  // licht en schaduwcamera passend bij de afmetingen
  const ext = Math.max(W, H) * 1.6;
  Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 0.5, far: 20 });
  sun.shadow.camera.updateProjectionMatrix();

  // positie van de aftelklok op het kaartje (in procenten van het scherm)
  const [a, b] = ct.layout.cd;
  document.documentElement.style.setProperty("--cd-top", `${a * 100}%`);
  document.documentElement.style.setProperty("--cd-bottom", `${(1 - b) * 100}%`);
  document.documentElement.classList.toggle("portrait", ct.layout.portrait);

  resizeRenderer();
}

function resizeRenderer() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

// ==========================================================
// Animatie
// ==========================================================
let openedAt = null;        // tijdstip van tikken (ms)
let countdownShown = false;
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
const cdWrap = document.getElementById("countdown-wrap");

function update(now) {
  const { W, H, FLAP_D, SEAL_Y, CARD_Y, CARD_Z, SLIDE, CH } = D;
  const t = FIXED_T != null ? FIXED_T : openedAt == null ? -1 : (now - openedAt) / 1000;
  const idle = now / 1000;

  // lakzegel breekt
  const crack = easeOut(seg(t, T.crack));
  sealBottom.position.y = SEAL_Y - 0.012 * crack;
  sealBottom.rotation.x = 0.12 * crack;

  // klep vouwt naar je toe open
  flap.rotation.x = -Math.PI * easeInOut(seg(t, T.flap));

  // kaartje schuift omhoog
  const s = easeInOut(seg(t, T.slide));
  const r = easeInOut(seg(t, T.reveal));
  card.position.set(0, CARD_Y + s * SLIDE, CARD_Z + r * 0.06);
  card.rotation.set(0, 0, 0);

  // envelop zakt weg
  env.position.y = -r * H * 1.25;

  // camera: envelop vult het scherm → envelop + kaartje → kaartje vult het scherm
  const fitEnv = (H / 2) / TAN * 0.985;
  const yMin = -H / 2, yMax = CARD_Y + CH / 2 + SLIDE + H * 0.03;
  const fitBoth = Math.max((yMax - yMin) / 2 / TAN, (W / 2) / (TAN * D.aspect)) * 1.04;
  const fitCard = (CH / 2) / TAN * 0.985;
  const breathe = t < 0 ? Math.sin(idle * 0.8) * 0.01 : 0;
  let camY = lerp(0, (yMin + yMax) / 2, s);
  let dist = lerp(fitEnv * (1 + breathe), fitBoth, s);
  camY = lerp(camY, CARD_Y + SLIDE, r);
  dist = lerp(dist, fitCard, r);
  camera.position.set(0, camY, dist + CARD_Z + r * 0.06);
  camera.lookAt(0, camY, 0);

  // licht beweegt een beetje mee met muis/telefoon → goudfolie glinstert
  pointer.sx += (pointer.x - pointer.sx) * 0.06;
  pointer.sy += (pointer.y - pointer.sy) * 0.06;
  const lx = -0.45 * W - 2 + pointer.sx * 2.5 + Math.sin(idle * 0.4) * 0.4;
  const ly = camY + H * 0.9 - pointer.sy * 2;
  sun.position.set(lx, ly, 6);
  sun.target.position.set(0, camY, 0);

  if (!countdownShown && t >= T.countdown) {
    countdownShown = true;
    cdWrap.classList.add("visible");
  }
}

function frame(now) {
  if (D && card) {
    update(now);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

function open() {
  if (openedAt != null) return;
  openedAt = performance.now();
  document.body.classList.add("opened");
}

function reset() {
  openedAt = null;
  countdownShown = false;
  cdWrap.classList.remove("visible");
  document.body.classList.remove("opened");
}

// ==========================================================
// Invoer
// ==========================================================
canvasEl.addEventListener("click", open);
addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") open(); });
document.getElementById("replay").addEventListener("click", (e) => {
  e.stopPropagation();
  reset();
  setTimeout(open, AUTO_OPEN_DELAY);
});

addEventListener("pointermove", (e) => {
  pointer.x = (e.clientX / innerWidth) * 2 - 1;
  pointer.y = (e.clientY / innerHeight) * 2 - 1;
});
addEventListener("deviceorientation", (e) => {
  if (e.gamma == null) return;
  pointer.x = Math.max(-1, Math.min(1, e.gamma / 25));
  pointer.y = Math.max(-1, Math.min(1, (e.beta - 45) / 25));
});

let resizeTimer;
addEventListener("resize", () => {
  resizeRenderer();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (Math.abs(innerWidth / innerHeight - D.aspect) / D.aspect > 0.04) build();
  }, 250);
});

// ==========================================================
// Aftelklok
// ==========================================================
const WEDDING = new Date(CONFIG.weddingDate);
const grid = document.getElementById("countdown");
const nums = Object.fromEntries([...grid.querySelectorAll("[data-unit]")].map((el) => [el.dataset.unit, el]));
const pad = (n) => String(n).padStart(2, "0");
let interval;
function tick() {
  const diff = WEDDING - new Date();
  if (diff <= 0) {
    grid.hidden = true;
    document.getElementById("countdown-done").hidden = false;
    clearInterval(interval);
    return;
  }
  const s = Math.floor(diff / 1000);
  nums.days.textContent = Math.floor(s / 86400);
  nums.hours.textContent = pad(Math.floor((s % 86400) / 3600));
  nums.minutes.textContent = pad(Math.floor((s % 3600) / 60));
  nums.seconds.textContent = pad(s % 60);
}
interval = setInterval(tick, 1000);
tick();

document.title = `${CONFIG.name1} & ${CONFIG.name2} · Save the Date`;
document.getElementById("sr-title").textContent =
  `Save the date: ${CONFIG.name1} & ${CONFIG.name2}, ${CONFIG.dateText}`;

// ==========================================================
// Start
// ==========================================================
(async function init() {
  await Promise.all([
    document.fonts.load('400 100px "Great Vibes"'),
    document.fonts.load('600 40px "Cormorant Garamond"'),
    document.fonts.load('500 40px "Cormorant Garamond"'),
    document.fonts.load('italic 400 40px "Cormorant Garamond"'),
  ]).catch(() => {});
  await build();
  renderer.compile(scene, camera);
  document.getElementById("loader").classList.add("hidden");
  requestAnimationFrame(frame);
  if (reduceMotion) { open(); openedAt -= 10000; }
  else setTimeout(open, AUTO_OPEN_DELAY);
})();
