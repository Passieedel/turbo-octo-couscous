import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { CONFIG } from "./config.js?v=8";

// ==========================================================
// Tijdlijn (seconden na het openen)
// ==========================================================
const T = {
  // de stappen overlappen, zodat het één doorlopende beweging is
  flip: [0, 2.1],         // envelop draait om (postzegel → achterkant met sticker)
  flap: [1.95, 3.45],     // klep met sticker klapt open, voering wordt zichtbaar
  slide: [3.0, 4.85],     // kaartje schuift uit de envelop
  present: [4.45, 6.35],   // kaartje komt naar voren, envelop schuift weg
  autoFlip: 6.75,         // kaartje komt met de achterkant (aquarel) boven en draait dan vanzelf om
  countdown: 7.25,         // aftelklok verschijnt
};
const CARD_FLIP_TIME = 1.2;
const AUTO_OPEN_DELAY = 1400; // ms: eerst even de voorkant met postzegel laten zien
const FOV = 28;
const V = "?v=8"; // verhogen bij nieuwe afbeeldingen, zodat browsers geen oude versie tonen

const params = new URLSearchParams(location.search);
const FIXED_T = params.has("t") ? parseFloat(params.get("t")) : null; // testen: ?t=2.0
const FIXED_FLIP = params.has("flip");                                 // testen: achterkant kaartje
const isMobile = matchMedia("(pointer: coarse)").matches;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ==========================================================
// Hulpfuncties
// ==========================================================
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const seg = (t, [a, b]) => clamp01((t - a) / (b - a));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;       // zacht op gang, zacht tot stilstand
const easeSoft = (t) => easeSine(easeSine(t) * 0.5 + t * 0.5);  // nog iets langer uitlopen
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeIn = (t) => t * t * t;
const smooth = (t) => t * t * (3 - 2 * t);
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
  addNoise(ctx, 30, seed);
  addFibers(ctx, 220, seed + 1, 0.12);
  return [c, ctx];
}

let maxAniso = 8;
function toTex(src, srgb = false) {
  const t = src instanceof HTMLCanvasElement ? new THREE.CanvasTexture(src) : new THREE.Texture(src);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  t.needsUpdate = true;
  return t;
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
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

function shapeFrom(points, dy = 0, flipY = false) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => {
    const yy = (flipY ? -y : y) + dy;
    i ? s.lineTo(x, yy) : s.moveTo(x, yy);
  });
  s.closePath();
  return s;
}

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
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
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.75 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#d6cfc3");
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 20);
const TAN = Math.tan(THREE.MathUtils.degToRad(FOV / 2));

// zacht raamlicht van linksboven
const sun = new THREE.DirectionalLight("#fffaf2", 2.0);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
sun.shadow.radius = 10;
sun.shadow.blurSamples = isMobile ? 10 : 16;
sun.shadow.bias = -0.0003;
sun.shadow.intensity = 0.7;
Object.assign(sun.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2, near: 0.5, far: 12 });
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight("#f7f5f0", "#a59d90", 0.45));

// linnen tafelkleed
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
  cx.fillStyle = "#d3cdc4"; cx.fillRect(0, 0, S, S);
  cx.globalCompositeOperation = "overlay"; cx.globalAlpha = 0.35; cx.drawImage(b, 0, 0);
  const map = toTex(c, true), bump = toTex(b);
  for (const t of [map, bump]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10); }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.2, roughness: 0.95 })
  );
  mesh.receiveShadow = true;
  scene.add(mesh);
})();

// ==========================================================
// Envelop en kaartje uit het echte drukwerk
// ==========================================================
// Eenheden: envelopbreedte = 1. De envelop ligt met de achterkant (klep) naar +z.
const GREEN = "#627050";
const GREEN_DARK = "#4f5a43";
const CARD_W = 0.94;
const CARD_H = CARD_W / 1.49;
const CARD_T = 0.0024;
const CARD_R = CARD_W * 0.034; // zo rond als de geprinte hoeken
const BOX_T = 0.002;      // dikte achterwand (voering + voorkant)
const Z = { card: 0.0028, pocket: 0.0048, flap: 0.0062, flapOpen: 0.0012 };

let BH, FLAP_D, shapes;
let envRoot, flap, card, cardFront;
let ready = false;

function greenPaper(w, h, seed, light = 0) {
  const [c, ctx] = makeCanvas(w, h);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, light ? "#5f6b52" : "#5b674e");
  g.addColorStop(1, light ? "#56624a" : "#535f47");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  addNoise(ctx, 7, seed);
  addFibers(ctx, 500, seed + 1, 0.035);
  return [c, ctx];
}

// voorkant: groen papier met de eigen postzegel en een poststempel
function frontTexture(stampImg, addressImg) {
  const w = 2048, h = Math.round(w * BH);
  const [c, ctx] = greenPaper(w, h, 101, 1);
  // adressticker, iets rechts van het midden en wat lager, zoals op een echte envelop
  const aw = w * 0.46, ah = aw * (addressImg.height / addressImg.width);
  ctx.save();
  ctx.translate(w * 0.56, h * 0.62);
  ctx.rotate(-0.006);
  ctx.shadowColor = "rgba(20,28,14,.35)"; ctx.shadowBlur = w * 0.005; ctx.shadowOffsetY = w * 0.0012;
  ctx.drawImage(addressImg, -aw / 2, -ah / 2, aw, ah);
  ctx.restore();

  const sw = w * 0.165, sh = sw / shapes.stampAspect;
  const sx = w - sw - w * 0.045, sy = h * 0.07;
  ctx.save();
  ctx.translate(sx + sw / 2, sy + sh / 2);
  ctx.rotate(0.012);
  ctx.shadowColor = "rgba(20,28,14,.45)"; ctx.shadowBlur = w * 0.006; ctx.shadowOffsetY = w * 0.0015;
  ctx.drawImage(stampImg, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();

  // poststempel: rond stempel + golflijnen, half over de zegel
  const r = rng(7);
  const ink = "rgba(28,30,34,0.62)";
  const pcx = sx - sw * 0.05, pcy = sy + sh * 0.58, pr = sw * 0.36;
  ctx.save();
  ctx.strokeStyle = ink; ctx.fillStyle = ink;
  ctx.lineWidth = w * 0.0022;
  ctx.globalCompositeOperation = "multiply";
  ctx.beginPath(); ctx.arc(pcx, pcy, pr, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(pcx, pcy, pr * 0.66, 0, Math.PI * 2); ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = `600 ${pr * 0.2}px "Cormorant Garamond"`;
  const ring = (text, start, dir) => {
    const chars = [...text];
    const step = (dir * 0.17 * 1.2) / (chars.length / 8);
    chars.forEach((ch, i) => {
      const a = start + i * step;
      ctx.save();
      ctx.translate(pcx + Math.cos(a) * pr * 0.83, pcy + Math.sin(a) * pr * 0.83);
      ctx.rotate(a + (dir > 0 ? Math.PI / 2 : -Math.PI / 2));
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
  };
  ring("SAVE THE DATE", -Math.PI / 2 - 0.95, 0.165);
  ring("NEDERLAND", Math.PI / 2 + 0.62, -0.17);
  ctx.font = `600 ${pr * 0.24}px "Cormorant Garamond"`;
  ctx.fillText("30 IX", pcx, pcy - pr * 0.14);
  ctx.fillText("2027", pcx, pcy + pr * 0.18);
  ctx.lineWidth = w * 0.0024;
  for (let i = 0; i < 5; i++) {
    const y = pcy - pr * 0.7 + i * pr * 0.35;
    ctx.beginPath();
    for (let x = pcx + pr * 1.15; x < sx + sw * 1.08; x += 4) {
      const yy = y + Math.sin((x - pcx) / (sw * 0.09)) * sw * 0.035;
      x === pcx + pr * 1.15 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.restore();
  addNoise(ctx, 3, 103);
  return toTex(c, true);
}

// zak (zijflappen + onderflap) met een V-opening die precies de stippellijn van de voering volgt
function pocketTexture() {
  const w = 2048, h = Math.round(w * BH);
  const px = (x) => (x + 0.5) * w;
  const py = (y) => -y * w; // y: 0 = vouwlijn, negatief naar beneden
  const [c, ctx] = greenPaper(w, h, 201);

  // rechter zijflap iets donkerder (licht komt van links)
  const g = ctx.createLinearGradient(w * 0.45, 0, w, 0);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(20,30,10,.12)");
  ctx.fillStyle = g; ctx.fillRect(w / 2, 0, w / 2, h);

  // onderflap
  const yTop = shapes.pocketEdge[Math.floor(shapes.pocketEdge.length / 2)][1];
  const xl = -0.137, xr = 0.136, rr = 0.035;
  const bottomFlap = (x) => {
    x.beginPath();
    x.moveTo(px(-0.5), py(-BH) + 4);
    x.lineTo(px(-0.485), py(-BH + 0.045));
    x.lineTo(px(xl - rr * 0.7), py(yTop - rr * 0.6));
    x.quadraticCurveTo(px(xl), py(yTop), px(xl + rr), py(yTop));
    x.lineTo(px(xr - rr), py(yTop));
    x.quadraticCurveTo(px(xr), py(yTop), px(xr + rr * 0.7), py(yTop - rr * 0.6));
    x.lineTo(px(0.485), py(-BH + 0.045));
    x.lineTo(px(0.5), py(-BH) + 4);
    x.closePath();
  };
  ctx.save();
  ctx.shadowColor = "rgba(20,28,12,.55)"; ctx.shadowBlur = w * 0.018; ctx.shadowOffsetY = -w * 0.002;
  const bg = ctx.createLinearGradient(0, py(yTop), 0, h);
  bg.addColorStop(0, "#5c6850"); bg.addColorStop(1, "#546048");
  ctx.fillStyle = bg; bottomFlap(ctx); ctx.fill();
  ctx.restore();
  addNoise(ctx, 6, 202);
  addFibers(ctx, 600, 203, 0.03);
  ctx.save();
  bottomFlap(ctx);
  ctx.strokeStyle = "rgba(255,255,255,.18)"; ctx.lineWidth = w * 0.0016; ctx.stroke();
  ctx.restore();

  // lichte papierrand langs de V-opening
  ctx.save();
  ctx.beginPath();
  shapes.pocketEdge.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y))));
  ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineWidth = w * 0.002; ctx.stroke();
  ctx.restore();

  const [b, bx] = paperBump(w, h, 204);
  bx.save(); bx.filter = "blur(3px)"; bottomFlap(bx);
  bx.strokeStyle = "rgb(225,225,225)"; bx.lineWidth = 7; bx.stroke(); bx.restore();
  return { map: toTex(c, true), bump: toTex(b) };
}

function flapOuterTexture() {
  const w = 2048, h = Math.round(w * FLAP_D);
  const [c, ctx] = greenPaper(w, h, 301, 1);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "rgba(0,0,0,.08)"); g.addColorStop(1, "rgba(255,255,255,.05)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const [b] = paperBump(w, h, 302);
  return { map: toTex(c, true), bump: toTex(b) };
}

async function buildScene() {
  const [sh, linerBody, flapInner, seal, stamp, cardF, cardB, address] = await Promise.all([
    fetch("assets/shapes.json" + V).then((r) => r.json()),
    loadImage("assets/liner-body.jpg" + V),
    loadImage("assets/flap-inner.jpg" + V),
    loadImage("assets/seal.webp" + V),
    loadImage("assets/stamp.webp" + V),
    loadImage("assets/card-front.jpg" + V),
    loadImage("assets/card-back.jpg" + V),
    loadImage("assets/address.webp" + V),
  ]);
  shapes = sh;
  BH = sh.bodyH;
  FLAP_D = Math.max(...sh.flap.map(([, y]) => y));

  envRoot = new THREE.Group();
  scene.add(envRoot);

  const greenMat = new THREE.MeshStandardMaterial({ color: GREEN_DARK, roughness: 0.9 });

  // achterwand: binnenkant = voering, buitenkant = voorkant met postzegel
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(1, BH, BOX_T),
    [greenMat, greenMat, greenMat, greenMat,
     new THREE.MeshStandardMaterial({ map: toTex(linerBody, true), roughness: 0.92 }),
     new THREE.MeshStandardMaterial({ map: frontTexture(stamp, address), roughness: 0.88 })]
  );
  back.castShadow = back.receiveShadow = true;
  envRoot.add(back);

  // zak met V-opening
  const pt = pocketTexture();
  const ps = new THREE.Shape();
  ps.moveTo(-0.5, -BH / 2);
  ps.lineTo(0.5, -BH / 2);
  [...sh.pocketEdge].reverse().forEach(([x, y]) => ps.lineTo(x, y + BH / 2));
  ps.closePath();
  const pg = new THREE.ShapeGeometry(ps, 8);
  remapUV(pg, (x, y) => [x + 0.5, (y + BH / 2) / BH]);
  const pocket = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({
    map: pt.map, bumpMap: pt.bump, bumpScale: 0.8, roughness: 0.88,
  }));
  pocket.position.z = Z.pocket;
  pocket.castShadow = pocket.receiveShadow = true;
  envRoot.add(pocket);

  // klep: draaipunt op de vouwlijn
  flap = new THREE.Group();
  flap.position.set(0, BH / 2, Z.flap);
  envRoot.add(flap);
  const ft = flapOuterTexture();
  const outerG = new THREE.ShapeGeometry(shapeFrom(sh.flap, 0, true), 12);
  remapUV(outerG, (x, y) => [x + 0.5, 1 + y / FLAP_D]);
  const outer = new THREE.Mesh(outerG, new THREE.MeshStandardMaterial({
    map: ft.map, bumpMap: ft.bump, bumpScale: 0.7, roughness: 0.88,
  }));
  outer.position.z = 0.0005;
  const innerG = new THREE.ShapeGeometry(shapeFrom(sh.flap), 12);
  remapUV(innerG, (x, y) => [x + 0.5, y / sh.flapInnerTop]);
  const inner = new THREE.Mesh(innerG, new THREE.MeshStandardMaterial({
    map: toTex(flapInner, true), roughness: 0.92,
  }));
  inner.rotation.x = Math.PI;   // dicht: voering naar binnen; open: voering naar boven
  inner.position.z = -0.0005;
  for (const m of [outer, inner]) { m.castShadow = m.receiveShadow = true; flap.add(m); }

  // sluitsticker: blijft heel en gaat mee met de klep
  const SEAL_D = 0.2;
  const sealMesh = new THREE.Mesh(
    new THREE.CircleGeometry(SEAL_D / 2, 64),
    new THREE.MeshPhysicalMaterial({
      map: toTex(seal, true), roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4,
    })
  );
  sealMesh.position.set(0, -FLAP_D + SEAL_D * 0.36, 0.0011);
  sealMesh.castShadow = true;
  sealMesh.receiveShadow = true;
  flap.add(sealMesh);
  // sticker steekt onder de klep uit en ligt daar op de zak
  sealMesh.renderOrder = 2;

  // kaartje: voorkant (foto + kalender) en achterkant (aquarel)
  const shape = roundedRect(CARD_W, CARD_H, CARD_R);
  const faceG = new THREE.ShapeGeometry(shape, 8);
  remapUV(faceG, (x, y) => [x / CARD_W + 0.5, y / CARD_H + 0.5]);
  const paper = new THREE.MeshStandardMaterial({ color: "#f3efe6", roughness: 0.9 });
  // rand iets kleiner dan de print, zodat er geen wit randje naast de afbeelding zichtbaar is
  const edgeG = new THREE.ExtrudeGeometry(roundedRect(CARD_W - 0.008, CARD_H - 0.008, CARD_R - 0.004), { depth: CARD_T, bevelEnabled: false, curveSegments: 8 });
  edgeG.translate(0, 0, -CARD_T / 2);
  card = new THREE.Group();
  // alleen de zijkant van de extrusie tekenen; voor- en achterkant zijn losse vlakken
  // (anders vecht de dop op telefoons met de foto en zie je een lege crème kaart)
  const edge = new THREE.Mesh(edgeG, [new THREE.MeshBasicMaterial({ visible: false }), paper]);
  const faceMat = (img) => new THREE.MeshStandardMaterial({
    map: toTex(img, true), roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  cardFront = new THREE.Mesh(faceG, faceMat(cardF));
  cardFront.position.z = CARD_T / 2 + 0.0002;
  const cardBack = new THREE.Mesh(faceG, faceMat(cardB));
  cardBack.rotation.y = Math.PI;
  cardBack.position.z = -CARD_T / 2 - 0.0002;
  for (const m of [edge, cardFront, cardBack]) { m.castShadow = m.receiveShadow = true; card.add(m); }
  scene.add(card);

  ready = true;
}

// ==========================================================
// Camera: past een rechthoek in een deel van het scherm
// ==========================================================
function fit(cx, cy, w, h, z, insets) {
  const W = innerWidth, H = innerHeight, aspect = W / H;
  const fh = (H - insets.top - insets.bottom) / H;
  const fw = (W - 2 * insets.side) / W;
  const d = Math.max(h / (2 * TAN * fh), w / (2 * TAN * aspect * fw));
  const visH = 2 * d * TAN;
  const offset = ((insets.bottom - insets.top) / 2 / H) * visH;
  return { x: cx, y: cy - offset, z: z + d };
}

function layout() {
  const W = innerWidth, H = innerHeight;
  const portrait = H > W;
  const m = Math.min(W, H);
  // kaartje + aftelklok als één blok, verticaal gecentreerd
  const cd = portrait ? 210 : Math.max(150, Math.min(200, H * 0.26));
  const gap = portrait ? 18 : 10;
  const side = portrait ? W * 0.04 : W * 0.06;
  const cardW = Math.min(W - 2 * side, (H - cd - gap - H * 0.08) * (CARD_W / CARD_H));
  const cardH = cardW * (CARD_H / CARD_W);
  const top = Math.max(H * 0.04, (H - cardH - gap - cd) / 2);
  return {
    portrait,
    env: { top: m * 0.1, bottom: m * 0.1, side: m * 0.06 },
    open: { top: m * 0.05, bottom: m * 0.05, side: m * 0.04 },
    card: { top, bottom: H - top - cardH, side: (W - cardW) / 2 },
    cdTop: top + cardH + gap,
    cdH: cd,
  };
}

let L = null;
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  L = layout();
  document.documentElement.style.setProperty("--cd-h", `${L.cdH}px`);
  document.documentElement.style.setProperty("--cd-top", `${L.cdTop}px`);
}

// ==========================================================
// Animatie
// ==========================================================
let openedAt = null;
let countdownShown = false;
let flipped = true, flipStart = -10, flipFrom = Math.PI; // begint met de achterkant boven
let autoFlipped = false;
const Q_BACK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
const cdWrap = document.getElementById("countdown-wrap");
const SLIDE = () => CARD_H + 0.075;
const PRESENT_Z = 0.16;
const tmpV = new THREE.Vector3();

function update(now) {
  const t = FIXED_T != null ? FIXED_T : openedAt == null ? -1 : (now - openedAt) / 1000;
  const idle = now / 1000;

  // 1. envelop draait om, met een boogje omhoog
  // rustig omdraaien zoals met de hand: een klein beetje optillen, draaien en neerleggen.
  // Alles hangt aan dezelfde vloeiende curve, zodat optillen en draaien samen lopen.
  const f = easeSine(seg(t, T.flip));
  const arc = Math.sin(f * Math.PI);
  envRoot.rotation.y = Math.PI * (1 - f);
  envRoot.rotation.z = arc * 0.025;
  envRoot.rotation.x = arc * -0.03;
  // hoog genoeg tillen dat de schuine rand nooit door de tafel steekt
  const lift = 0.5 * Math.abs(Math.sin(Math.PI * f)) * 1.04 + arc * 0.03;

  // 2. klep klapt open; na 90° zakt het draaipunt zodat de klep plat achter de envelop ligt
  const fp = easeSoft(seg(t, T.flap));
  flap.rotation.x = -Math.PI * fp;
  flap.position.z = lerp(Z.flap, Z.flapOpen, smooth(clamp01((fp - 0.45) / 0.4)));

  // 3. kaartje schuift eruit, 4. komt naar voren terwijl de envelop wegschuift
  const s = easeSoft(seg(t, T.slide));
  const p = easeSoft(seg(t, T.present));
  const visH = 2 * TAN * fit(0, 0, CARD_W, CARD_H, PRESENT_Z, L.card).z;
  const envDrop = easeSine(seg(t, [T.present[0] - 0.1, T.present[1]])) * (visH + 1.1);
  // liggend op de voorkant steken zak en klep naar beneden: dan iets hoger leggen
  envRoot.position.set(0, -envDrop, BOX_T / 2 + 0.0085 * (1 - f) + lift);

  const restY = -BH / 2 + CARD_H / 2 + 0.014;
  const slideY = restY + s * SLIDE();
  // het kaartje blijft onder de zak (die tot aan de bovenrand komt) tot de onderkant eruit is;
  // pas daarna mag het omhoog naar de camera
  const cardBottom = slideY - CARD_H / 2;
  const clear = smooth(clamp01((cardBottom - BH / 2 + 0.005) / 0.05));
  const slideZ = Z.card + clear * 0.008;
  const cardBaseY = lerp(slideY, 0.0, p);
  card.position.set(0, cardBaseY + envRoot.position.y * (1 - s), lerp(slideZ + BOX_T / 2, PRESENT_Z, p * clear));
  card.visible = t >= T.flap[0];

  // kaartje omdraaien (na het tikken)
  if (!autoFlipped && FIXED_T == null && t >= T.autoFlip) { autoFlipped = true; turnCard(); }
  let ct = clamp01((now / 1000 - flipStart) / CARD_FLIP_TIME);
  if (FIXED_T != null && !FIXED_FLIP) {
    // testen met ?t=: zelfde automatische omdraai, maar op vaste tijd
    flipped = t < T.autoFlip; flipFrom = Math.PI;
    ct = flipped ? 1 : clamp01((t - T.autoFlip) / CARD_FLIP_TIME);
  }
  if (FIXED_FLIP) ct = 1;
  const fe = easeSoft(ct);
  const target = flipped || FIXED_FLIP ? Math.PI : 0;
  const rotY = lerp(flipFrom, target, fe);
  card.rotation.set(Math.sin(fe * Math.PI) * 0.06 * (target ? 1 : -1), rotY, 0);
  card.position.z += Math.sin(fe * Math.PI) * 0.12;
  // zolang de envelop nog draait, draait het kaartje binnenin gewoon mee
  if (f < 1) {
    envRoot.updateMatrixWorld();
    card.position.copy(envRoot.localToWorld(tmpV.set(0, restY, Z.card)));
    card.quaternion.copy(envRoot.quaternion).multiply(Q_BACK);
  }

  // camera
  const camEnv = fit(0, 0, 1, BH, BOX_T + lift, L.env); // camera gaat mee omhoog: envelop blijft even groot
  const openTop = BH / 2 + Math.max(FLAP_D * easeOut(clamp01(fp * 1.4)), (restY + SLIDE() + CARD_H / 2 - BH / 2) * s);
  const camOpen = fit(0, (openTop - BH / 2) / 2, 1, openTop + BH / 2, 0, L.open);
  const camCard = fit(0, 0, CARD_W, CARD_H, PRESENT_Z, L.card);
  const o = easeSine(clamp01((t - T.flap[0] + 0.5) / 1.9));
  let cx = lerp(camEnv.x, camOpen.x, o), cy = lerp(camEnv.y, camOpen.y, o), cz = lerp(camEnv.z, camOpen.z, o);
  cx = lerp(cx, camCard.x, p); cy = lerp(cy, camCard.y, p); cz = lerp(cz, camCard.z, p);

  // klein beetje parallax met muis/telefoon
  pointer.sx += (pointer.x - pointer.sx) * 0.05;
  pointer.sy += (pointer.y - pointer.sy) * 0.05;
  const px = pointer.sx * 0.015, py = -pointer.sy * 0.012;
  camera.position.set(cx + px, cy + py, cz);
  camera.lookAt(cx + px * 0.3, cy + py * 0.3, 0);

  // licht van linksboven, beweegt licht mee
  sun.position.set(cx - 1.6 + pointer.sx * 0.6 + Math.sin(idle * 0.3) * 0.1, cy + 2.0 - pointer.sy * 0.5, 4.5);
  sun.target.position.set(cx, cy, 0);

  if (!countdownShown && t >= T.countdown) {
    countdownShown = true;
    cdWrap.classList.add("visible");
    document.body.classList.add("presented");
  }
}

function frame(now) {
  if (ready) {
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

function flipCard() {
  if (!countdownShown || !autoFlipped) return;
  turnCard();
  document.body.classList.add("flipped-once");
}

function turnCard() {
  const now = performance.now() / 1000;
  // huidige hoek als startpunt, zodat dubbel tikken soepel blijft
  const ct = easeSoft(clamp01((now - flipStart) / CARD_FLIP_TIME));
  flipFrom = lerp(flipFrom, flipped ? Math.PI : 0, ct);
  flipped = !flipped;
  flipStart = now;
}

function reset() {
  openedAt = null;
  countdownShown = false;
  flipped = true; flipFrom = Math.PI; flipStart = -10; autoFlipped = false;
  cdWrap.classList.remove("visible");
  document.body.classList.remove("opened", "presented");
}

// ==========================================================
// Invoer
// ==========================================================
canvasEl.addEventListener("click", () => (openedAt == null ? open() : flipCard()));
addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") openedAt == null ? open() : flipCard();
});
document.getElementById("flip").addEventListener("click", (e) => { e.stopPropagation(); flipCard(); });
document.getElementById("replay").addEventListener("click", (e) => {
  e.stopPropagation();
  reset();
  setTimeout(open, 600);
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
addEventListener("resize", resize);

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
  resize();
  await document.fonts.load('600 40px "Cormorant Garamond"').catch(() => {});
  await buildScene();
  renderer.compile(scene, camera);
  update(performance.now());
  renderer.render(scene, camera);
  document.getElementById("loader").classList.add("hidden");
  requestAnimationFrame(frame);
  if (reduceMotion) { open(); openedAt -= 20000; }
  else setTimeout(open, AUTO_OPEN_DELAY);
})();
