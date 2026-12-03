import { getMuted, setMuted } from './store.js';

let context = null;
let muted = getMuted();

function ensureContext() {
  if (typeof window === 'undefined') return null;
  if (!context) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    context = new AudioCtor();
  }
  if (context.state === 'suspended') {
    context.resume().catch(() => {});
  }
  return context;
}

function tone(frequency, duration = 0.12, type = 'sine', volume = 0.06, delay = 0) {
  if (muted) return;
  const ctx = ensureContext();
  if (!ctx) return;

  const start = ctx.currentTime + delay;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

function sweep(from, to, duration = 0.5, volume = 0.05) {
  if (muted) return;
  const ctx = ensureContext();
  if (!ctx) return;

  const start = ctx.currentTime;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sawtooth';
  oscillator.frequency.setValueAtTime(from, start);
  oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

export const sound = {
  unlock() {
    ensureContext();
  },
  click() {
    tone(660, 0.06, 'square', 0.035);
  },
  join() {
    tone(523, 0.1, 'triangle', 0.05);
    tone(784, 0.14, 'triangle', 0.05, 0.09);
  },
  start() {
    tone(392, 0.12, 'triangle', 0.05);
    tone(523, 0.12, 'triangle', 0.05, 0.12);
    tone(659, 0.2, 'triangle', 0.06, 0.24);
  },
  spin() {
    sweep(180, 720, 0.7, 0.035);
  },
  correct() {
    tone(659, 0.1, 'triangle', 0.06);
    tone(880, 0.1, 'triangle', 0.06, 0.1);
    tone(1175, 0.22, 'triangle', 0.06, 0.2);
  },
  wrong() {
    tone(220, 0.18, 'sawtooth', 0.05);
    tone(165, 0.28, 'sawtooth', 0.05, 0.16);
  },
  tick() {
    tone(880, 0.04, 'square', 0.025);
  },
  finish() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((note, index) => tone(note, 0.22, 'triangle', 0.06, index * 0.14));
  },
};

export function toggleMuted() {
  muted = !muted;
  setMuted(muted);
  if (!muted) tone(660, 0.08, 'triangle', 0.05);
  return muted;
}

export function isMuted() {
  return muted;
}
