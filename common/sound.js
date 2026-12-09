// Short sound effects, synthesized with Web Audio so there are no audio files
// to load. Each player turns them on or off for themselves; the choice is
// remembered in this browser.
import { local, load, save } from './storage.js';

const KEY = 'gn-sound'; // one sound setting for every game on the site
let ctx = null;
let enabled = load(local, KEY) ?? load(local, 'ct-sound') ?? true;

export const soundOn = () => enabled;

export function setSound(on) {
  enabled = on;
  save(local, KEY, on);
  if (on) unlockAudio();
}

/** Browsers only allow audio after the person has clicked or typed on the page. */
export function unlockAudio() {
  if (!enabled) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    ctx = null;
  }
}

function tone(freq, start, length, { type = 'sine', volume = 0.12 } = {}) {
  const t = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

const SOUNDS = {
  turn: () => { tone(660, 0, 0.18); tone(880, 0.12, 0.28); }, // you're the encryptor
  clues: () => { tone(520, 0, 0.12, { type: 'triangle' }); tone(780, 0.1, 0.18, { type: 'triangle' }); }, // time to guess
  good: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.1, 0.25)), // your round went well
  bad: () => { tone(330, 0, 0.2, { type: 'sawtooth', volume: 0.05 }); tone(247, 0.18, 0.35, { type: 'sawtooth', volume: 0.05 }); },
  tick: () => tone(1200, 0, 0.05, { type: 'square', volume: 0.04 }), // last seconds on the clock
  chat: () => tone(990, 0, 0.08, { type: 'triangle', volume: 0.06 }),
  card: () => { tone(220, 0, 0.05, { type: 'triangle', volume: 0.08 }); tone(165, 0.03, 0.08, { type: 'triangle', volume: 0.06 }); }, // a card put down
  join: () => tone(740, 0, 0.1, { type: 'triangle', volume: 0.06 }),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.32)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * 0.18, 0.36, { type: 'triangle' })),
};

export function play(name) {
  if (!enabled || !ctx || ctx.state !== 'running' || !SOUNDS[name]) return;
  try {
    SOUNDS[name]();
  } catch {
    // never let a sound break the game
  }
}
