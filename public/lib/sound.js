import { getMuted, setMuted } from './store.js';

let ctx = null;
let master = null;
let reverb = null;
let noiseBuffer = null;
let muted = getMuted();

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function makeImpulse(context) {
  const rate = context.sampleRate;
  const length = Math.floor(rate * 1.8);
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const decay = Math.pow(1 - i / length, 2.6);
      data[i] = (Math.random() * 2 - 1) * decay;
    }
  }
  return buffer;
}

function ensureContext() {
  if (typeof window === 'undefined') return null;

  if (!ctx) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    ctx = new AudioCtor();

    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.85;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 16;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.22;

    master.connect(limiter);
    limiter.connect(ctx.destination);

    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx);
    reverb = ctx.createGain();
    reverb.gain.value = 0.2;
    reverb.connect(convolver);
    convolver.connect(master);

    noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.8), ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function output(node, { pan = 0, send = 0 } = {}) {
  const context = ensureContext();
  if (!context) return;

  const panner = context.createStereoPanner();
  panner.pan.value = clamp(pan, -1, 1);
  node.connect(panner);
  panner.connect(master);

  if (send > 0 && reverb) {
    const wet = context.createGain();
    wet.gain.value = send;
    panner.connect(wet);
    wet.connect(reverb);
  }
}

function tone({
  freq,
  freqEnd,
  type = 'sine',
  dur = 0.2,
  gain = 0.08,
  attack = 0.006,
  pan = 0,
  send = 0.12,
  when = 0,
  detune = 0,
}) {
  if (muted) return;
  const context = ensureContext();
  if (!context) return;

  const start = context.currentTime + when;
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(Math.max(20, freq), start);
  if (freqEnd) {
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + dur);
  }
  oscillator.detune.value = detune;

  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  oscillator.connect(envelope);
  output(envelope, { pan, send });

  oscillator.start(start);
  oscillator.stop(start + dur + 0.04);
}

function noise({
  dur = 0.2,
  gain = 0.06,
  type = 'bandpass',
  freq = 1200,
  freqEnd,
  q = 1,
  pan = 0,
  send = 0.08,
  when = 0,
}) {
  if (muted) return;
  const context = ensureContext();
  if (!context || !noiseBuffer) return;

  const start = context.currentTime + when;
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;

  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(Math.max(40, freq), start);
  if (freqEnd) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + dur);
  }

  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  source.connect(filter);
  filter.connect(envelope);
  output(envelope, { pan, send });

  source.start(start);
  source.stop(start + dur + 0.04);
}

function chord(frequencies, { dur = 0.6, gain = 0.03, when = 0, type = 'triangle' } = {}) {
  frequencies.forEach((freq, index) => {
    tone({
      freq,
      type,
      dur,
      gain,
      when: when + index * 0.008,
      send: 0.35,
      pan: (index - (frequencies.length - 1) / 2) * 0.12,
    });
  });
}

export const sound = {
  unlock() {
    ensureContext();
  },

  click() {
    noise({ dur: 0.028, gain: 0.032, type: 'highpass', freq: 1900, freqEnd: 3200, q: 0.6 });
    tone({ freq: 1250, freqEnd: 820, type: 'triangle', dur: 0.045, gain: 0.028 });
  },

  join() {
    tone({ freq: 523.25, type: 'triangle', dur: 0.14, gain: 0.05, send: 0.3 });
    tone({ freq: 783.99, type: 'triangle', dur: 0.18, gain: 0.05, when: 0.09, send: 0.34 });
    tone({ freq: 1046.5, type: 'sine', dur: 0.22, gain: 0.03, when: 0.18, send: 0.4 });
  },

  start() {
    noise({ dur: 0.5, gain: 0.05, type: 'bandpass', freq: 220, freqEnd: 1400, q: 1.1, send: 0.2 });
    chord([261.63, 329.63, 392.0], { dur: 0.9, gain: 0.028 });
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
      tone({
        freq,
        type: 'triangle',
        dur: 0.2,
        gain: 0.07,
        when: 0.12 + index * 0.11,
        send: 0.32,
      });
    });
  },

  roundStart() {
    tone({ freq: 392.0, type: 'triangle', dur: 0.12, gain: 0.05, send: 0.25 });
    tone({ freq: 523.25, type: 'triangle', dur: 0.16, gain: 0.05, when: 0.09, send: 0.3 });
    noise({ dur: 0.28, gain: 0.03, type: 'bandpass', freq: 500, freqEnd: 1600, q: 1.2, send: 0.15 });
  },

  spin() {
    noise({
      dur: 0.95,
      gain: 0.075,
      type: 'bandpass',
      freq: 160,
      freqEnd: 1100,
      q: 1.4,
      send: 0.18,
    });
    tone({ freq: 65, freqEnd: 120, type: 'sine', dur: 0.85, gain: 0.06, send: 0.1 });
    tone({ freq: 900, freqEnd: 1800, type: 'sine', dur: 0.55, gain: 0.018, send: 0.3 });
  },

  tick(speed = 600) {
    const velocity = clamp(speed / 1500, 0, 1);
    const gain = 0.012 + 0.038 * (1 - velocity);
    const freq = 2100 + (1 - velocity) * 900 + Math.random() * 120;
    const pan = (Math.random() - 0.5) * 0.28;

    noise({
      dur: 0.02,
      gain: gain * 1.7,
      type: 'bandpass',
      freq,
      q: 7,
      pan,
      send: 0.05,
    });
    tone({
      freq: freq * 0.55,
      freqEnd: freq * 0.34,
      type: 'triangle',
      dur: 0.03,
      gain: gain * 0.9,
      attack: 0.001,
      pan,
      send: 0.03,
    });
  },

  land() {
    tone({ freq: 150, freqEnd: 52, type: 'sine', dur: 0.34, gain: 0.2, send: 0.08 });
    noise({ dur: 0.07, gain: 0.05, type: 'lowpass', freq: 700, q: 0.7 });
    tone({ freq: 880, type: 'triangle', dur: 0.6, gain: 0.07, send: 0.42 });
    tone({ freq: 1318.5, type: 'sine', dur: 0.75, gain: 0.045, when: 0.02, send: 0.48 });
    tone({ freq: 1760, type: 'sine', dur: 0.5, gain: 0.02, when: 0.04, send: 0.5 });
  },

  correct() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
      tone({
        freq,
        type: 'triangle',
        dur: 0.24,
        gain: 0.065,
        when: index * 0.085,
        send: 0.36,
        pan: (index - 1.5) * 0.1,
      });
    });
    chord([523.25, 659.25, 783.99], { dur: 0.7, gain: 0.02, when: 0.28 });
  },

  wrong() {
    tone({ freq: 233.08, freqEnd: 185.0, type: 'triangle', dur: 0.34, gain: 0.055, send: 0.18 });
    tone({
      freq: 174.61,
      freqEnd: 138.59,
      type: 'triangle',
      dur: 0.42,
      gain: 0.045,
      when: 0.07,
      send: 0.18,
    });
    tone({ freq: 90, freqEnd: 60, type: 'sine', dur: 0.3, gain: 0.08, send: 0.05 });
  },

  countdown(seconds) {
    const urgent = seconds <= 3;
    tone({
      freq: urgent ? 987.77 : 659.25,
      type: 'triangle',
      dur: urgent ? 0.1 : 0.07,
      gain: urgent ? 0.055 : 0.035,
      send: 0.2,
    });
  },

  finish() {
    chord([261.63, 329.63, 392.0, 523.25], { dur: 1.5, gain: 0.026, when: 0.1 });
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, index) => {
      tone({
        freq,
        type: 'triangle',
        dur: 0.26,
        gain: 0.075,
        when: index * 0.13,
        send: 0.4,
        pan: (index - 2) * 0.09,
      });
    });
    noise({ dur: 0.6, gain: 0.035, type: 'highpass', freq: 3000, when: 0.65, send: 0.45 });
  },
};

export function toggleMuted() {
  muted = !muted;
  setMuted(muted);

  const context = ensureContext();
  if (context && master) {
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setTargetAtTime(muted ? 0 : 0.85, context.currentTime, 0.015);
  }

  if (!muted) {
    tone({ freq: 880, type: 'triangle', dur: 0.09, gain: 0.05, send: 0.2 });
  }
  return muted;
}

export function isMuted() {
  return muted;
}
