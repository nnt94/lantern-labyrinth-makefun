// Lantern Labyrinth — tiny WebAudio synth. No audio files, no network:
// every sound is a few oscillators and a noise-free envelope, created on
// the first user gesture so the browser never blocks it.

let ctx = null;
let muted = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function ensureContext() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

function tone(freq, dur, { type = 'sine', gain = 0.12, slideTo = null, delay = 0 } = {}) {
  if (muted) return;
  const ac = ensureContext();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export const sfx = {
  step() { tone(180 + Math.random() * 40, 0.05, { type: 'triangle', gain: 0.025 }); },
  bump() { tone(90, 0.09, { type: 'square', gain: 0.05, slideTo: 60 }); },
  gem() { tone(880, 0.12, { gain: 0.1 }); tone(1318, 0.18, { gain: 0.09, delay: 0.06 }); },
  key() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, { type: 'triangle', gain: 0.12, delay: i * 0.09 })); },
  door() { tone(196, 0.5, { type: 'sawtooth', gain: 0.06, slideTo: 392 }); tone(784, 0.4, { gain: 0.08, delay: 0.25 }); },
  hurt() { tone(320, 0.3, { type: 'sawtooth', gain: 0.12, slideTo: 110 }); },
  wraith() { tone(740, 0.35, { type: 'sine', gain: 0.05, slideTo: 520 }); },
  hint() { tone(1046, 0.15, { gain: 0.07 }); tone(1568, 0.2, { gain: 0.06, delay: 0.08 }); },
  click() { tone(660, 0.06, { type: 'triangle', gain: 0.06 }); },
  clear() { [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.35, { type: 'triangle', gain: 0.13, delay: i * 0.11 })); },
  over() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.4, { type: 'triangle', gain: 0.12, delay: i * 0.16 })); },
};
