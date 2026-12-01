import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { CONFIG } from "./config.js";

// ==========================================================
// Afmetingen (1 eenheid ≈ 10 cm)
// ==========================================================
const W = 2.2;          // envelop breedte
const H = 1.42;         // envelop hoogte
const FLAP_D = 0.82;    // diepte bovenklep
const CW = 2.0;         // kaartje breedte
const CH = 1.29;        // kaartje hoogte
const CT = 0.007;       // kaartje dikte
const SEAL_R = 0.15;
const SEAL_Y = -0.07;
const PIVOT_Z = 0.0095; // scharnier van de klep
const CARD_Z = 0.0088;

// Tijdlijn (seconden)
const T = {
  sealCrack: [1.2, 1.55],
  flap: [1.35, 2.85],
  slide: [2.75, 4.1],
  hero: [4.0, 5.6],
  countdown: 5.1,
};

const params = new URLSearchParams(location.search);
const FIXED_T = params.has("t") ? parseFloat(params.get("t")) : null;
const isMobile = matchMedia("(pointer: coarse)").matches;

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
  c.width = w; c.height = h;
  return [c, c.getContext("2d", { willReadFrequently: true })];
}

function addNoise(ctx, w, h, amount, seed = 1) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const r = rng(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

// papiervezels: korte, lichte en donkere krulletjes
function addFibers(ctx, w, h, count, seed = 3, alpha = 0.06) {
  const r = rng(seed);
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < count; i++) {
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

function paperBumpCanvas(w, h, seed) {
  const [c, ctx] = makeCanvas(w, h);
  ctx.fillStyle = "rgb(128,128,128)";
  ctx.fillRect(0, 0, w, h);
  addNoise(ctx, w, h, 34, seed);
  addFibers(ctx, w, h, (w * h) / 220, seed + 1, 0.12);
  return [c, ctx];
}

let maxAniso = 8;
function toTex(canvas, { srgb = false, repeat = null } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

// UV's voor platte vormen opnieuw berekenen
function remapUV(geom, fn) {
  const pos = geom.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = fn(pos.getX(i), pos.getY(i));
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

// ==========================================================
// Texturen
// ==========================================================
function drawLiner(ctx, w, h, scale = 1) {
  ctx.fillStyle = "#efe6d5";
  ctx.fillRect(0, 0, w, h);
  const step = 56 * scale;
  const r = rng(11);
  ctx.save();
  for (let y = -step; y < h + step; y += step) {
    for (let x = -step; x < w + step; x += step) {
      const ox = ((y / step) % 2) * step * 0.5;
      const cx = x + ox + (r() - 0.5) * 6, cy = y + (r() - 0.5) * 6;
      // twee blaadjes
      for (const [dx, dy, rot] of [[-8, -6, -0.7], [10, 8, 0.8]]) {
        ctx.save();
        ctx.translate(cx + dx * scale, cy + dy * scale);
        ctx.rotate(rot + (r() - 0.5) * 0.3);
        ctx.fillStyle = "rgba(150,168,138,.85)";
        ctx.beginPath();
        ctx.ellipse(0, 0, 11 * scale, 4.4 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,128,100,.6)";
        ctx.lineWidth = 0.8 * scale;
        ctx.beginPath(); ctx.moveTo(-9 * scale, 0); ctx.lineTo(9 * scale, 0); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = "#c3a05c";
      ctx.beginPath(); ctx.arc(cx + 22 * scale, cy - 16 * scale, 2.4 * scale, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

function tableTextures() {
  const S = 1024;
  const [b, bx] = makeCanvas(S, S);
  bx.fillStyle = "rgb(128,128,128)";
  bx.fillRect(0, 0, S, S);
  const r = rng(5);
  // linnen: horizontale en verticale draden met kleine onregelmatigheden
  for (let y = 0; y < S; y += 2) {
    const v = 100 + r() * 70;
    bx.fillStyle = `rgba(${v},${v},${v},.55)`;
    bx.fillRect(0, y, S, 1);
    if (r() < 0.12) { // 'slub' (dikker stukje draad)
      const x = r() * S, l = 20 + r() * 120;
      bx.fillStyle = `rgba(${v + 40},${v + 40},${v + 40},.6)`;
      bx.fillRect(x, y - 0.5, l, 2);
    }
  }
  for (let x = 0; x < S; x += 2) {
    const v = 100 + r() * 70;
    bx.fillStyle = `rgba(${v},${v},${v},.45)`;
    bx.fillRect(x, 0, 1, S);
  }
  addNoise(bx, S, S, 26, 9);

  const [c, cx] = makeCanvas(S, S);
  cx.fillStyle = "#d3ccc0";
  cx.fillRect(0, 0, S, S);
  cx.globalCompositeOperation = "overlay";
  cx.globalAlpha = 0.35;
  cx.drawImage(b, 0, 0);
  cx.globalAlpha = 1;
  cx.globalCompositeOperation = "source-over";
  return { map: toTex(c, { srgb: true, repeat: [9, 9] }), bump: toTex(b, { repeat: [9, 9] }) };
}

function pocketTextures() {
  const w = 1100, h = Math.round(1100 * (H / W));
  const [c, ctx] = makeCanvas(w, h);
  // zijflappen
  let g = ctx.createLinearGradient(0, 0, w / 2, 0);
  g.addColorStop(0, "#a0af95"); g.addColorStop(1, "#b2bfa8");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w / 2 + 1, h);
  g = ctx.createLinearGradient(w, 0, w / 2, 0);
  g.addColorStop(0, "#94a389"); g.addColorStop(1, "#aab79f");
  ctx.fillStyle = g; ctx.fillRect(w / 2, 0, w / 2, h);
  // naad tussen zijflappen
  ctx.strokeStyle = "rgba(40,50,35,.25)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(w / 2, h * 0.5); ctx.lineTo(w / 2, h * 0.62); ctx.stroke();

  const bottomFlap = (x) => {
    x.beginPath();
    x.moveTo(-4, h + 4);
    x.lineTo(w * 0.465, h * 0.615);
    x.quadraticCurveTo(w * 0.5, h * 0.575, w * 0.535, h * 0.615);
    x.lineTo(w + 4, h + 4);
    x.closePath();
  };
  // onderflap met schaduw op de zijflappen
  ctx.save();
  ctx.shadowColor = "rgba(25,35,20,.5)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = -2;
  g = ctx.createLinearGradient(0, h * 0.58, 0, h);
  g.addColorStop(0, "#b9c6ae"); g.addColorStop(1, "#a4b399");
  ctx.fillStyle = g;
  bottomFlap(ctx); ctx.fill();
  ctx.restore();
  ctx.save();
  bottomFlap(ctx);
  ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
  // lichte omgevouwen randen
  ctx.strokeStyle = "rgba(255,255,255,.16)"; ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, w - 6, h - 6);
  addNoise(ctx, w, h, 9, 21);
  addFibers(ctx, w, h, 1800, 22, 0.035);

  const [b, bx] = paperBumpCanvas(w, h, 31);
  bx.save();
  bx.filter = "blur(3px)";
  bottomFlap(bx);
  bx.strokeStyle = "rgb(230,230,230)"; bx.lineWidth = 6; bx.stroke();
  bx.restore();
  bx.save();
  bx.filter = "blur(4px)";
  bx.strokeStyle = "rgb(200,200,200)"; bx.lineWidth = 10;
  bx.strokeRect(0, 0, w, h);
  bx.restore();
  return { map: toTex(c, { srgb: true }), bump: toTex(b) };
}

function backTextures() {
  const w = 1100, h = Math.round(1100 * (H / W));
  const [c, ctx] = makeCanvas(w, h);
  drawLiner(ctx, w, h, 1);
  // diepte: binnenin de envelop is het donkerder
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "rgba(30,35,22,0.05)");
  g.addColorStop(0.5, "rgba(30,35,22,0.25)");
  g.addColorStop(1, "rgba(30,35,22,0.5)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  addNoise(ctx, w, h, 8, 41);
  return { map: toTex(c, { srgb: true }) };
}

function flapTextures() {
  const w = 1100, h = Math.round(1100 * (FLAP_D / W));
  const [o, ox] = makeCanvas(w, h);
  const g = ox.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#9fae94"); g.addColorStop(1, "#b4c1a9");
  ox.fillStyle = g; ox.fillRect(0, 0, w, h);
  addNoise(ox, w, h, 9, 51);
  addFibers(ox, w, h, 900, 52, 0.035);

  const [l, lx] = makeCanvas(w, h);
  lx.fillStyle = "#b0bea5"; lx.fillRect(0, 0, w, h);
  lx.save();
  lx.beginPath();
  lx.moveTo(w * 0.035, 0);
  lx.lineTo(w * 0.965, 0);
  lx.lineTo(w * 0.53, h * 0.9);
  lx.quadraticCurveTo(w * 0.5, h * 0.95, w * 0.47, h * 0.9);
  lx.closePath();
  lx.clip();
  drawLiner(lx, w, h, 1);
  lx.restore();
  addNoise(lx, w, h, 8, 53);

  const [b] = paperBumpCanvas(w, h, 54);
  return { outer: toTex(o, { srgb: true }), liner: toTex(l, { srgb: true }), bump: toTex(b) };
}

async function cardTextures() {
  await Promise.all([
    document.fonts.load('400 250px "Great Vibes"'),
    document.fonts.load('600 62px "Cormorant Garamond"'),
    document.fonts.load('500 128px "Cormorant Garamond"'),
    document.fonts.load('italic 400 66px "Cormorant Garamond"'),
  ]).catch(() => {});

  const w = 2048, h = Math.round(2048 * (CH / CW));
  const styles = {
    color: { paper: "#f5f2eb", foil: "#b8995c", ink: "#2c382a" },
    orm:   { paper: "rgb(0,232,0)", foil: "rgb(0,95,255)", ink: "rgb(0,200,0)" },
    bump:  { paper: "rgb(128,128,128)", foil: "rgb(92,92,92)", ink: "rgb(100,100,100)" },
  };

  const layout = (ctx, s) => {
    const cx = w / 2;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    // dubbele goudfolie rand
    ctx.strokeStyle = s.foil;
    ctx.lineWidth = 5; ctx.strokeRect(72, 72, w - 144, h - 144);
    ctx.lineWidth = 2; ctx.strokeRect(92, 92, w - 184, h - 184);

    ctx.fillStyle = s.foil;
    ctx.font = '600 60px "Cormorant Garamond"';
    ctx.letterSpacing = "24px";
    ctx.fillText("SAVE THE DATE", cx + 12, 330);
    ctx.letterSpacing = "0px";

    // namen
    let size = 250;
    const parts = [CONFIG.name1, " & ", CONFIG.name2];
    let widths;
    do {
      ctx.font = `400 ${size}px "Great Vibes"`;
      widths = parts.map((p) => ctx.measureText(p).width);
      size -= 6;
    } while (widths.reduce((a, b) => a + b) > w * 0.8 && size > 80);
    let x = cx - widths.reduce((a, b) => a + b) / 2;
    ctx.textAlign = "left";
    parts.forEach((p, i) => {
      ctx.fillStyle = i === 1 ? s.foil : s.ink;
      ctx.fillText(p, x, 600);
      x += widths[i];
    });
    ctx.textAlign = "center";

    // scheidingslijn met sterretje
    ctx.strokeStyle = s.foil; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 300, 712); ctx.lineTo(cx - 45, 712);
    ctx.moveTo(cx + 45, 712); ctx.lineTo(cx + 300, 712);
    ctx.stroke();
    ctx.fillStyle = s.foil;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 ? 8 : 24;
      ctx.lineTo(cx + Math.cos(a) * rr, 712 + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = s.ink;
    ctx.font = '500 124px "Cormorant Garamond"';
    ctx.letterSpacing = "18px";
    ctx.fillText(CONFIG.dateText, cx + 9, 900);
    ctx.letterSpacing = "2px";
    ctx.font = 'italic 400 66px "Cormorant Garamond"';
    ctx.globalAlpha = 0.85;
    ctx.fillText(CONFIG.note, cx, 1030);
    ctx.globalAlpha = 1;
    ctx.letterSpacing = "0px";
  };

  const [c, cctx] = makeCanvas(w, h);
  cctx.fillStyle = styles.color.paper; cctx.fillRect(0, 0, w, h);
  addNoise(cctx, w, h, 7, 61);
  addFibers(cctx, w, h, 9000, 62, 0.03);
  layout(cctx, styles.color);

  const [o, octx] = makeCanvas(w, h);
  octx.fillStyle = styles.orm.paper; octx.fillRect(0, 0, w, h);
  layout(octx, styles.orm);

  const [b, bctx] = paperBumpCanvas(w, h, 63);
  bctx.filter = "blur(1.6px)";
  layout(bctx, styles.bump);
  bctx.filter = "none";

  // achterkant
  const [k, kctx] = makeCanvas(1024, 660);
  kctx.fillStyle = styles.color.paper; kctx.fillRect(0, 0, 1024, 660);
  addNoise(kctx, 1024, 660, 7, 64);
  addFibers(kctx, 1024, 660, 2500, 65, 0.03);

  return {
    map: toTex(c, { srgb: true }),
    orm: toTex(o),
    bump: toTex(b),
    back: toTex(k, { srgb: true }),
  };
}

function sealBump() {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = "rgb(150,150,150)"; ctx.fillRect(0, 0, S, S);
  addNoise(ctx, S, S, 18, 71);
  ctx.filter = "blur(2px)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgb(70,70,70)";
  ctx.font = '400 150px "Great Vibes"';
  ctx.fillText(CONFIG.initials, S / 2, S / 2 + 12);
  ctx.strokeStyle = "rgb(80,80,80)";
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S * 0.29, 0, Math.PI * 2); ctx.stroke();
  // kleine 'blaadjes' rond de rand van de stempel
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.save();
    ctx.translate(S / 2 + Math.cos(a) * S * 0.255, S / 2 + Math.sin(a) * S * 0.255);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath(); ctx.ellipse(0, 0, 9, 3.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.filter = "none";
  return toTex(c);
}

// ==========================================================
// Scène
// ==========================================================
const canvasEl = document.getElementById("scene");
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: "high-performance" });
} catch (e) {
  fallback();
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.75 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#bdb5a8");
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;

const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 100);

// licht: warm 'raamlicht' van linksboven met zachte schaduwen
const sun = new THREE.DirectionalLight("#fff5e8", 2.2);
sun.position.set(-3.2, 7, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -6; sun.shadow.camera.right = 6;
sun.shadow.camera.top = 6; sun.shadow.camera.bottom = -6;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 20;
sun.shadow.radius = 16;
sun.shadow.intensity = 0.8;
sun.shadow.blurSamples = 24;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(new THREE.HemisphereLight("#f6f4ef", "#a9a194", 0.35));

// tafel (linnen)
const tableTex = tableTextures();
const table = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshStandardMaterial({ map: tableTex.map, bumpMap: tableTex.bump, bumpScale: 1.4, roughness: 0.95 })
);
table.rotation.x = -Math.PI / 2;
table.receiveShadow = true;
scene.add(table);

// ----- Envelop -----
const env = new THREE.Group();
env.rotation.x = -Math.PI / 2;
env.rotation.z = 0.035;
scene.add(env);

const pocketTex = pocketTextures();
const backTex = backTextures();
const flapTex = flapTextures();
const sageMat = new THREE.MeshStandardMaterial({ color: "#a3b298", roughness: 0.9 });

// achterwand
const back = new THREE.Mesh(
  new THREE.BoxGeometry(W, H, 0.004),
  [sageMat, sageMat, sageMat, sageMat,
   new THREE.MeshStandardMaterial({ map: backTex.map, roughness: 0.92 }), sageMat]
);
back.position.z = 0.002;
back.castShadow = back.receiveShadow = true;
env.add(back);

// voorkant met V-opening
const pocketShape = new THREE.Shape();
pocketShape.moveTo(-W / 2, -H / 2);
pocketShape.lineTo(W / 2, -H / 2);
pocketShape.lineTo(W / 2, H / 2);
pocketShape.lineTo(0.06, 0.035);
pocketShape.quadraticCurveTo(0, -0.005, -0.06, 0.035);
pocketShape.lineTo(-W / 2, H / 2);
pocketShape.closePath();
const pocketGeo = new THREE.ShapeGeometry(pocketShape, 24);
remapUV(pocketGeo, (x, y) => [x / W + 0.5, y / H + 0.5]);
const pocket = new THREE.Mesh(
  pocketGeo,
  new THREE.MeshStandardMaterial({ map: pocketTex.map, bumpMap: pocketTex.bump, bumpScale: 0.9, roughness: 0.88 })
);
pocket.position.z = 0.014;
pocket.castShadow = pocket.receiveShadow = true;
env.add(pocket);

// bovenklep (draait om het scharnier)
const flapShape = new THREE.Shape();
flapShape.moveTo(-W / 2, 0);
flapShape.lineTo(W / 2, 0);
flapShape.lineTo(0.1, -FLAP_D + 0.065);
flapShape.quadraticCurveTo(0, -FLAP_D - 0.005, -0.1, -FLAP_D + 0.065);
flapShape.closePath();
const flapGeo = new THREE.ShapeGeometry(flapShape, 24);
remapUV(flapGeo, (x, y) => [x / W + 0.5, 1 + y / FLAP_D]);

const flap = new THREE.Group();
flap.position.set(0, H / 2, PIVOT_Z);
env.add(flap);
const flapOuter = new THREE.Mesh(
  flapGeo,
  new THREE.MeshStandardMaterial({ map: flapTex.outer, bumpMap: flapTex.bump, bumpScale: 0.8, roughness: 0.88 })
);
flapOuter.position.z = 0.0075;
const flapInner = new THREE.Mesh(
  flapGeo,
  new THREE.MeshStandardMaterial({ map: flapTex.liner, roughness: 0.9 })
);
flapInner.rotation.y = Math.PI;
flapInner.position.z = 0.007;
for (const m of [flapOuter, flapInner]) { m.castShadow = m.receiveShadow = true; flap.add(m); }

// lakzegel: twee helften (de bovenste blijft aan de klep plakken)
const sealMat = new THREE.MeshPhysicalMaterial({
  color: "#6f1222", roughness: 0.32, clearcoat: 0.55, clearcoatRoughness: 0.32,
  bumpMap: sealBump(), bumpScale: 2.2, side: THREE.DoubleSide,
});
function sealHalf(phiStart) {
  const pts = [
    [0.0, 0.022], [0.06, 0.0222], [0.088, 0.0228], [0.097, 0.03], [0.108, 0.032],
    [0.122, 0.028], [0.136, 0.02], [0.146, 0.011], [0.151, 0.004], [0.148, 0.0],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const g = new THREE.LatheGeometry(pts, 40, phiStart, Math.PI);
  // onregelmatige rand
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr > 0.11) {
      const a = Math.atan2(x, z);
      const n = Math.sin(3 * a + 1) * 0.5 + Math.sin(7 * a + 2) * 0.3 + Math.sin(13 * a) * 0.2;
      const k = 1 + 0.07 * n * ((rr - 0.11) / 0.04);
      p.setX(i, x * k); p.setZ(i, z * k);
    }
  }
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  remapUV(g, (x, y) => [x / (2 * SEAL_R) + 0.5, y / (2 * SEAL_R) + 0.5]);
  const m = new THREE.Mesh(g, sealMat);
  m.castShadow = true;
  return m;
}
const sealTop = sealHalf(Math.PI / 2);
sealTop.position.set(0, SEAL_Y - H / 2, 0.008);
flap.add(sealTop);
const sealBottom = sealHalf(-Math.PI / 2);
sealBottom.position.set(0, SEAL_Y, PIVOT_Z + 0.008);
env.add(sealBottom);

// ----- Kaartje -----
const card = new THREE.Group();
scene.add(card);
let cardMesh;

// ----- Nabewerking: scherptediepte -----
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
);
composer.addPass(new RenderPass(scene, camera));
const bokeh = new BokehPass(scene, camera, { focus: 6, aperture: 0.002, maxblur: 0.006 });
composer.addPass(bokeh);
composer.addPass(new OutputPass());

// ==========================================================
// Camera-indeling (past zich aan elk scherm aan)
// ==========================================================
const ELEV = THREE.MathUtils.degToRad(64);
const viewDir = new THREE.Vector3(0, Math.sin(ELEV), Math.cos(ELEV));
const L = { start: {}, end: {}, hero: {} };

function layout() {
  const w = innerWidth, h = innerHeight, aspect = w / h;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = aspect;
  camera.fov = aspect < 0.75 ? 38 : 30;
  camera.updateProjectionMatrix();
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const sinE = Math.sin(ELEV);

  // begin: gesloten envelop vult het beeld
  L.start.target = new THREE.Vector3(0, 0, 0.02);
  L.start.dist = Math.max((W * 1.08) / (0.86 * aspect * 2 * tan), (H * sinE) / (0.6 * 2 * tan));
  // eind: ruimte voor de open klep en het kaartje
  const spanY = H / 2 + 1.45 + CH / 2 + 0.05 + H / 2; // van onderkant envelop tot bovenkant kaart
  L.end.target = new THREE.Vector3(0, 0, -(spanY / 2 - H / 2));
  L.end.dist = Math.max((W * 1.08) / (0.9 * aspect * 2 * tan), (spanY * sinE) / (0.9 * 2 * tan));

  // tijdens het laatste deel schuift de camera over het tafelkleed, weg van de envelop
  L.heroCam = { target: L.end.target.clone().add(new THREE.Vector3(0, 0, -spanY * (aspect < 0.9 ? 1.15 : 0.62))), dist: L.end.dist };

  // kaartje 'in de hand' voor de camera
  const portrait = aspect < 0.9;
  const fh = portrait ? 0.42 : 0.56, fw = portrait ? 0.9 : 0.8;
  const d = Math.max(CH / (fh * 2 * tan), CW / (fw * aspect * 2 * tan));
  const vh = 2 * d * tan;
  const topMargin = portrait ? 0.1 : 0.06;
  L.hero.dist = d;
  L.hero.up = vh * (0.5 - topMargin) - CH / 2;
  document.documentElement.style.setProperty("--card-bottom", `${(topMargin + CH / vh) * 100}vh`);
}

function cameraAt(k) {
  const [a, b, kk] = k <= 1 ? [L.start, L.end, k] : [L.end, L.heroCam, k - 1];
  const target = a.target.clone().lerp(b.target, kk);
  const dist = lerp(a.dist, b.dist, kk);
  return { target, pos: target.clone().addScaledVector(viewDir, dist), dist };
}

// ==========================================================
// Animatie
// ==========================================================
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tableQuat = new THREE.Quaternion();
const heroQuat = new THREE.Quaternion();
const tiltEuler = new THREE.Euler();
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
let startTime = performance.now();
let countdownShown = false;

function update(now) {
  const t = FIXED_T ?? (now - startTime) / 1000;

  // camera: rustige 'dolly' bij binnenkomst en mee omhoog met het kaartje
  const intro = easeOut(clamp01(t / 1.6));
  const camK = easeInOut(seg(t, [2.4, 4.2])) + easeInOut(seg(t, [4.0, 5.8]));
  const cam = cameraAt(camK);
  const introOffset = (1 - intro) * 0.12 * cam.dist;
  camera.position.copy(cam.pos).addScaledVector(viewDir, introOffset);
  camera.position.x += (1 - intro) * 0.25;
  camera.lookAt(cam.target);
  camera.updateMatrixWorld();

  // zegel breekt: kleine 'knak'
  const crack = seg(t, T.sealCrack);
  sealBottom.rotation.x = -0.12 * Math.sin(crack * Math.PI) * (1 - seg(t, [1.6, 2.2])) ;
  sealBottom.position.y = SEAL_Y - 0.006 * easeOut(crack);

  // klep gaat open (180°)
  const f = easeInOut(seg(t, T.flap));
  flap.rotation.x = -Math.PI * f;

  // kaartje schuift eruit
  const s = easeInOut(seg(t, T.slide));
  tmpV.set(0, -0.02 + s * 1.47, CARD_Z + s * 0.004);
  env.updateMatrixWorld();
  const tablePos = env.localToWorld(tmpV.clone());
  env.getWorldQuaternion(tableQuat);

  // en komt naar de kijker toe
  const hRaw = seg(t, T.hero);
  const h = easeInOut(hRaw);
  const endCam = cameraAt(2);
  const camQ = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(endCam.pos, endCam.target, new THREE.Vector3(0, 1, 0))
  );
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ);
  const heroPos = endCam.pos.clone().addScaledVector(fwd, L.hero.dist).addScaledVector(up, L.hero.up);

  // zacht zweven + meekantelen met muis/vinger
  pointer.sx += (pointer.x - pointer.sx) * 0.08;
  pointer.sy += (pointer.y - pointer.sy) * 0.08;
  const idle = FIXED_T == null ? t : 0;
  tiltEuler.set(
    (0.03 * Math.sin(idle * 0.7) - pointer.sy * 0.22) * h,
    (0.04 * Math.sin(idle * 0.53 + 1) + pointer.sx * 0.3) * h + Math.sin(hRaw * Math.PI) * 0.25,
    Math.sin(hRaw * Math.PI) * -0.06
  );
  heroQuat.copy(camQ).multiply(tmpQ.setFromEuler(tiltEuler));

  card.position.lerpVectors(tablePos, heroPos, h);
  card.position.y += Math.sin(hRaw * Math.PI) * 0.35;
  card.position.addScaledVector(up, 0.012 * Math.sin(idle * 0.9) * h);
  card.quaternion.slerpQuaternions(tableQuat, heroQuat, h);

  // scherptediepte: eerst op de envelop, daarna op het kaartje
  const focusEnv = cam.dist;
  const focusCard = camera.position.distanceTo(card.position);
  bokeh.uniforms.focus.value = h > 0 ? lerp(focusEnv, focusCard, h) : focusEnv;
  bokeh.uniforms.aperture.value = lerp(0.0012, 0.0045, h);

  if (!countdownShown && t >= T.countdown) {
    countdownShown = true;
    document.getElementById("countdown-wrap").classList.add("visible");
  }
}

function frame(now) {
  update(now);
  composer.render();
  requestAnimationFrame(frame);
}

// ==========================================================
// Invoer
// ==========================================================
addEventListener("pointermove", (e) => {
  pointer.x = (e.clientX / innerWidth) * 2 - 1;
  pointer.y = (e.clientY / innerHeight) * 2 - 1;
});
document.addEventListener("pointerleave", () => { pointer.x = pointer.y = 0; });
addEventListener("deviceorientation", (e) => {
  if (e.gamma == null) return;
  pointer.x = Math.max(-1, Math.min(1, e.gamma / 25));
  pointer.y = Math.max(-1, Math.min(1, (e.beta - 45) / 25));
});
addEventListener("resize", layout);

document.getElementById("replay").addEventListener("click", () => {
  startTime = performance.now();
  countdownShown = false;
  document.getElementById("countdown-wrap").classList.remove("visible");
});

// ==========================================================
// Aftelklok
// ==========================================================
const WEDDING = new Date(CONFIG.weddingDate);
const grid = document.getElementById("countdown");
const nums = Object.fromEntries(
  [...grid.querySelectorAll("[data-unit]")].map((el) => [el.dataset.unit, el])
);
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

function fallback() {
  document.getElementById("loader").classList.add("hidden");
  document.getElementById("countdown-wrap").classList.add("visible");
}

// ==========================================================
// Start
// ==========================================================
(async function init() {
  const ct = await cardTextures();
  const edge = new THREE.MeshStandardMaterial({ color: "#efe9dc", roughness: 0.9 });
  const front = new THREE.MeshStandardMaterial({
    map: ct.map,
    roughnessMap: ct.orm, roughness: 1,
    metalnessMap: ct.orm, metalness: 1,
    bumpMap: ct.bump, bumpScale: 1.6,
  });
  const backMat = new THREE.MeshStandardMaterial({ map: ct.back, roughness: 0.92 });
  cardMesh = new THREE.Mesh(new THREE.BoxGeometry(CW, CH, CT), [edge, edge, edge, edge, front, backMat]);
  cardMesh.castShadow = cardMesh.receiveShadow = true;
  card.add(cardMesh);

  layout();
  renderer.compile(scene, camera);
  document.getElementById("loader").classList.add("hidden");
  startTime = performance.now();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) startTime -= 6000;
  requestAnimationFrame(frame);
})();
