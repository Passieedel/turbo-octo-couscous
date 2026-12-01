// ==========================================================
// Instellingen — pas hier de datum/tijd van de bruiloft aan
// ==========================================================
const WEDDING_DATE = new Date("2027-09-30T00:00:00"); // lokale tijd

const stage = document.getElementById("stage");
const replayBtn = document.getElementById("replay");
const doneMsg = document.getElementById("countdown-done");
const grid = document.getElementById("countdown");
const nums = {
  days: grid.querySelector('[data-unit="days"]'),
  hours: grid.querySelector('[data-unit="hours"]'),
  minutes: grid.querySelector('[data-unit="minutes"]'),
  seconds: grid.querySelector('[data-unit="seconds"]'),
};

// ---------- Envelop-animatie ----------
const STEPS = [
  ["seal-off", 700],  // zegel verdwijnt
  ["open", 1100],     // klep vouwt open
  ["rise", 2000],     // kaartje schuift omhoog
  ["done", 3500],     // envelop verdwijnt, aftelklok verschijnt
];
let timers = [];

function playIntro() {
  timers.forEach(clearTimeout);
  timers = [];

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion) {
    STEPS.forEach(([cls]) => stage.classList.add(cls));
    return;
  }
  STEPS.forEach(([cls, delay]) => {
    timers.push(setTimeout(() => stage.classList.add(cls), delay));
  });
}

function resetIntro() {
  // Zonder overgangen terug naar de gesloten envelop
  stage.querySelectorAll("*").forEach((el) => (el.style.transition = "none"));
  STEPS.forEach(([cls]) => stage.classList.remove(cls));
  void stage.offsetHeight; // reflow forceren
  stage.querySelectorAll("*").forEach((el) => (el.style.transition = ""));
}

replayBtn.addEventListener("click", () => {
  resetIntro();
  playIntro();
});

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
