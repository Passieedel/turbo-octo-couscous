// ==========================================================
// Instellingen — pas hier namen en datum/tijd aan
// ==========================================================
const CONFIG = {
  name1: "Naam",
  name2: "Naam",
  initials: "N&N",                         // op het lakzegel
  weddingDate: "2027-09-30T00:00:00",      // lokale tijd
};

const WEDDING_DATE = new Date(CONFIG.weddingDate);

const stage = document.getElementById("stage");
const tilt = document.getElementById("card-tilt");
const replayBtn = document.getElementById("replay");
const doneMsg = document.getElementById("countdown-done");
const grid = document.getElementById("countdown");
const nums = {
  days: grid.querySelector('[data-unit="days"]'),
  hours: grid.querySelector('[data-unit="hours"]'),
  minutes: grid.querySelector('[data-unit="minutes"]'),
  seconds: grid.querySelector('[data-unit="seconds"]'),
};

// ---------- Namen invullen ----------
document.querySelector(".name-1").textContent = CONFIG.name1;
document.querySelector(".name-2").textContent = CONFIG.name2;
document.querySelectorAll(".seal-initials").forEach((t) => (t.textContent = CONFIG.initials));
document.title = `${CONFIG.name1} & ${CONFIG.name2} · Save the Date`;

// ---------- Envelop-animatie ----------
const STEPS = [
  ["seal-off", 1300],     // lakzegel breekt
  ["open", 1800],         // klep vouwt open
  ["rise", 2700],         // kaartje schuift eruit
  ["done", 4400],         // envelop verdwijnt, aftelklok verschijnt
  ["interactive", 5600],  // kaartje beweegt mee met de muis
];
let timers = [];

function playIntro() {
  timers.forEach(clearTimeout);
  timers = [];
  stage.classList.add("arrive");

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    STEPS.forEach(([cls]) => stage.classList.add(cls));
    return;
  }
  STEPS.forEach(([cls, delay]) => {
    timers.push(setTimeout(() => stage.classList.add(cls), delay));
  });
}

function resetIntro() {
  const all = stage.querySelectorAll("*");
  all.forEach((el) => (el.style.transition = "none"));
  stage.classList.remove("arrive", ...STEPS.map(([cls]) => cls));
  resetTilt();
  void stage.offsetHeight; // reflow forceren
  all.forEach((el) => (el.style.transition = ""));
}

replayBtn.addEventListener("click", () => {
  resetIntro();
  playIntro();
});

// ---------- Kaartje kantelen met de muis ----------
function resetTilt() {
  tilt.style.setProperty("--rx", "0deg");
  tilt.style.setProperty("--ry", "0deg");
  tilt.style.setProperty("--gx", "50%");
  tilt.style.setProperty("--gy", "0%");
}

let frame = null;
window.addEventListener("pointermove", (e) => {
  if (!stage.classList.contains("interactive") || e.pointerType === "touch") return;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    const r = tilt.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2) / 1.5));
    const y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2) / 1.5));
    tilt.style.setProperty("--rx", `${(-y * 9).toFixed(2)}deg`);
    tilt.style.setProperty("--ry", `${(x * 11).toFixed(2)}deg`);
    tilt.style.setProperty("--gx", `${50 + x * 50}%`);
    tilt.style.setProperty("--gy", `${50 + y * 50}%`);
  });
});
document.addEventListener("pointerleave", resetTilt);

// ---------- Aftelklok ----------
let interval;
const pad = (n) => String(n).padStart(2, "0");

function tick() {
  const diff = WEDDING_DATE - new Date();

  if (diff <= 0) {
    grid.hidden = true;
    doneMsg.hidden = false;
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
playIntro();
