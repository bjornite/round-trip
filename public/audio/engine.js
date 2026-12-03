/**
 * Procedural synthwave graph. Scheduling uses a short lookahead timer,
 * never the render loop. The same graph renders live or into an
 * OfflineAudioContext via scheduleUntil().
 */

import { CUES, EFFECT_WINDOWS_MS, eventsAt, midiToHz } from "./logic.js";

const LOOKAHEAD = 0.14;
const SCHEDULE_MS = 25;

export function createEngine(ctx, options = {}) {
  const setIntervalImpl = options.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearIntervalImpl = options.clearInterval || ((id) => clearInterval(id));
  const autoSchedule = options.autoSchedule !== false;

  const sampleRate = ctx.sampleRate || 44100;
  const noise = makeNoise(ctx, sampleRate);
  const impulse = makeImpulse(ctx, sampleRate);

  const music = ctx.createGain();
  music.gain.value = 1;
  const padBus = ctx.createGain();
  padBus.gain.value = 1;
  padBus.connect(music);

  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 1800;
  tone.Q.value = 0.7;

  const crusher = ctx.createWaveShaper();
  crusher.curve = crushCurve(5);
  crusher.oversample = "4x";
  const dry = ctx.createGain();
  dry.gain.value = 1;
  const wet = ctx.createGain();
  wet.gain.value = 0;

  const stutterGain = ctx.createGain();
  stutterGain.gain.value = 1;
  const burst = ctx.createGain();
  burst.gain.value = 1;

  const lag = ctx.createDelay(1);
  lag.delayTime.value = 0;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 18;
  compressor.ratio.value = 3.2;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.22;

  const master = ctx.createGain();
  master.gain.value = 0.0001;

  const verb = ctx.createConvolver();
  verb.buffer = impulse;
  const verbGate = ctx.createGain();
  verbGate.gain.value = 0;
  verb.connect(verbGate);
  verbGate.connect(music);

  const leadDelay = ctx.createDelay(0.8);
  leadDelay.delayTime.value = 0.28;
  const leadFb = ctx.createGain();
  leadFb.gain.value = 0.28;
  const leadWet = ctx.createGain();
  leadWet.gain.value = 0.22;
  leadDelay.connect(leadFb);
  leadFb.connect(leadDelay);
  leadDelay.connect(leadWet);
  leadWet.connect(music);

  music.connect(tone);
  tone.connect(dry);
  tone.connect(crusher);
  crusher.connect(wet);
  dry.connect(stutterGain);
  wet.connect(stutterGain);
  stutterGain.connect(burst);
  burst.connect(lag);
  lag.connect(compressor);
  compressor.connect(master);
  master.connect(ctx.destination);

  const live = [];
  const holds = [];
  let cueId = null;
  let armedOnce = null;
  let intensity = 0.4;
  let step = 0;
  let nextTime = 0;
  let muted = true;
  let volume = 0.8;
  let busyUntil = 0;
  let filterBusyUntil = 0;
  let timer = null;

  function baseCutoff() {
    if (cueId === "round") return 1500 + intensity * 3600;
    if (cueId === "sting") return 4600;
    return 1700;
  }

  function track(node, stopAt) {
    live.push({ node, stopAt });
    if (live.length > 80) {
      const now = ctx.currentTime;
      for (let i = live.length - 1; i >= 0; i--) if (live[i].stopAt < now) live.splice(i, 1);
    }
  }

  function held(time) {
    for (const span of holds) if (time >= span.start && time < span.end) return true;
    return false;
  }

  function retuneDelay(bpm) {
    const dotted = (60 / bpm) * 0.75;
    leadDelay.delayTime.setValueAtTime(Math.min(0.5, dotted), ctx.currentTime);
  }

  function setIntensity(value) {
    if (Math.abs(value - intensity) < 0.02) return;
    intensity = value;
    glideCutoff(ctx.currentTime);
  }

  function glideCutoff(t) {
    if (t < filterBusyUntil) return;
    tone.frequency.cancelScheduledValues(t);
    tone.frequency.setValueAtTime(baseCutoff(), t);
  }

  function setCue(id, nextIntensity = intensity) {
    if (!CUES[id]) return;
    if (id === armedOnce) return;
    if (id === cueId) {
      setIntensity(nextIntensity);
      return;
    }
    cueId = id;
    if (CUES[id].once) armedOnce = id;
    else armedOnce = null;
    intensity = nextIntensity;
    step = 0;
    nextTime = ctx.currentTime + 0.04;
    retuneDelay(CUES[id].bpm);
    const t = ctx.currentTime;
    glideCutoff(t);
    music.gain.cancelScheduledValues(t);
    music.gain.setValueAtTime(0.0001, t);
    music.gain.linearRampToValueAtTime(1, t + 0.12);
  }

  function setMuted(next) {
    muted = !!next;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value || 0.0001), t);
    master.gain.linearRampToValueAtTime(muted ? 0.0001 : volume, t + 0.04);
    if (!muted && nextTime < t) nextTime = t + 0.05;
  }

  function setVolume(next) {
    volume = Math.min(1, Math.max(0, Number(next) || 0));
    if (muted) return;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value || volume), t);
    master.gain.linearRampToValueAtTime(Math.max(0.0001, volume), t + 0.03);
  }

  function playEvent(event, time, bpm) {
    const beats = event.beats ?? 0.2;
    const dur = Math.max(0.04, beats * (60 / bpm));
    const gain = event.gain ?? 1;
    if (event.voice === "kick") playKick(time, gain);
    else if (event.voice === "snare") playSnare(time, gain);
    else if (event.voice === "hat") playHat(time, gain, false);
    else if (event.voice === "openhat") playHat(time, gain, true);
    else if (event.voice === "bell") playBell(time, gain);
    else if (event.voice === "chime") playChime(time, event.midi, dur, gain);
    else if (event.voice === "bass") playBass(time, event.midi, dur, gain);
    else if (event.voice === "lead") playLead(time, event.midi, dur, gain);
    else if (event.voice === "pad") playPad(time, event.midis, dur, gain);
    else if (event.voice === "cymbal") playCymbal(time, gain);
  }

  function scheduleUntil(endTime) {
    if (!cueId || muted) return;
    const cue = CUES[cueId];
    const stepDur = 60 / cue.bpm / 4;
    let guard = 0;
    while (nextTime < endTime && guard < 20000) {
      guard += 1;
      if (!held(nextTime)) {
        const events = eventsAt(cueId, step, intensity);
        for (const event of events) playEvent(event, nextTime, cue.bpm);
      }
      step += 1;
      if (step >= cue.steps) {
        if (cue.once) {
          cueId = null;
          return;
        }
        step = 0;
      }
      nextTime += stepDur;
    }
  }

  function tick() {
    scheduleUntil(ctx.currentTime + LOOKAHEAD);
  }

  function envGain(value, time, attack, hold, release) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, value), time + attack);
    if (hold > 0) gain.gain.setValueAtTime(Math.max(0.0001, value), time + attack + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + attack + hold + release);
    return gain;
  }

  function startOsc(type, freq, time, stopAt, detune = 0) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (detune) osc.detune.setValueAtTime(detune, time);
    osc.start(time);
    osc.stop(stopAt);
    track(osc, stopAt);
    return osc;
  }

  function playKick(time, gain) {
    const osc = startOsc("sine", 156, time, time + 0.26);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.09);
    const amp = envGain(0.46 * gain, time, 0.004, 0, 0.2);
    osc.connect(amp);
    amp.connect(music);
    const click = startOsc("square", 190, time, time + 0.02);
    const clickAmp = envGain(0.05 * gain, time, 0.001, 0, 0.012);
    click.connect(clickAmp);
    clickAmp.connect(music);
    const t = time;
    padBus.gain.cancelScheduledValues(t);
    padBus.gain.setValueAtTime(1, t);
    padBus.gain.linearRampToValueAtTime(0.62, t + 0.03);
    padBus.gain.linearRampToValueAtTime(1, t + 0.26);
  }

  function playSnare(time, gain) {
    const body = startOsc("triangle", 196, time, time + 0.16);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.12);
    const bodyAmp = envGain(0.16 * gain, time, 0.004, 0, 0.12);
    body.connect(bodyAmp);
    bodyAmp.connect(music);

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 1400;
    const noiseAmp = envGain(0.2 * gain, time, 0.002, 0, 0.1);
    src.connect(hp);
    hp.connect(noiseAmp);
    noiseAmp.connect(music);
    src.start(time, (time * 3) % 1.5, 0.16);
    src.stop(time + 0.18);

    if (gain >= 0.6) {
      const send = ctx.createGain();
      send.gain.setValueAtTime(0.55 * gain, time);
      hp.connect(send);
      send.connect(verb);
      verbGate.gain.setValueAtTime(0.0001, time);
      verbGate.gain.linearRampToValueAtTime(0.42, time + 0.02);
      verbGate.gain.setValueAtTime(0.42, time + 0.1);
      verbGate.gain.linearRampToValueAtTime(0.0001, time + 0.14);
    }
  }

  function playHat(time, gain, open) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = open ? 5200 : 7000;
    const amp = envGain(open ? 0.09 * gain : 0.055 * gain, time, 0.002, 0, open ? 0.16 : 0.04);
    src.connect(hp);
    hp.connect(amp);
    amp.connect(music);
    src.start(time, (time * 1.7) % 1.4, open ? 0.18 : 0.05);
    src.stop(time + (open ? 0.2 : 0.06));
  }

  function playBell(time, gain) {
    const partials = [1864, 2489, 3140];
    for (let i = 0; i < partials.length; i++) {
      const osc = startOsc("sine", partials[i], time, time + 0.12, i === 2 ? 8 : 0);
      const amp = envGain(0.055 * gain * (1 - i * 0.22), time, 0.002, 0, 0.1);
      osc.connect(amp);
      amp.connect(music);
    }
  }

  function playChime(time, midi, dur, gain) {
    const freq = midiToHz(midi);
    const osc = startOsc("sine", freq, time, time + dur + 0.05);
    const sparkle = startOsc("triangle", freq * 2.01, time, time + dur + 0.05);
    const amp = envGain(0.07 * gain, time, 0.006, dur * 0.35, dur * 0.6);
    const amp2 = envGain(0.03 * gain, time, 0.004, 0, dur * 0.45);
    osc.connect(amp);
    sparkle.connect(amp2);
    amp.connect(music);
    amp2.connect(music);
  }

  function playBass(time, midi, dur, gain) {
    const freq = midiToHz(midi);
    const saw = startOsc("sawtooth", freq, time, time + dur + 0.04);
    const sub = startOsc("sine", freq / 2, time, time + dur + 0.04);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 9;
    const open = cueId === "lobby" ? 420 : 520 + intensity * 1100;
    filter.frequency.setValueAtTime(140, time);
    filter.frequency.exponentialRampToValueAtTime(open, time + 0.03);
    filter.frequency.exponentialRampToValueAtTime(150, time + dur);
    const amp = envGain(cueId === "lobby" ? 0.16 * gain : 0.2 * gain, time, 0.008, dur * 0.25, dur * 0.55);
    const subAmp = envGain(0.1 * gain, time, 0.006, dur * 0.3, dur * 0.5);
    saw.connect(filter);
    filter.connect(amp);
    amp.connect(music);
    sub.connect(subAmp);
    subAmp.connect(music);
  }

  function playLead(time, midi, dur, gain) {
    const freq = midiToHz(midi);
    const osc = startOsc("square", freq, time, time + dur + 0.05, -4);
    const twin = startOsc("square", freq, time, time + dur + 0.05, 6);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 5;
    filter.frequency.setValueAtTime(600, time);
    filter.frequency.exponentialRampToValueAtTime(1800 + intensity * 1600, time + 0.08);
    filter.frequency.exponentialRampToValueAtTime(700, time + dur);
    const amp = envGain(0.11 * gain, time, 0.01, dur * 0.25, dur * 0.55);
    osc.connect(filter);
    twin.connect(filter);
    filter.connect(amp);
    amp.connect(music);
    amp.connect(leadDelay);
  }

  function playPad(time, midis, dur, gain) {
    for (const midi of midis || []) {
      for (const detune of [-7, 7]) {
        const osc = startOsc("sawtooth", midiToHz(midi), time, time + dur + 0.06, detune);
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.Q.value = 0.8;
        filter.frequency.setValueAtTime(280, time);
        filter.frequency.linearRampToValueAtTime(700 + intensity * 500, time + 0.9);
        const amp = envGain(0.028 * gain, time, 0.35, Math.max(0.05, dur - 0.7), 0.45);
        osc.connect(filter);
        filter.connect(amp);
        amp.connect(padBus);
      }
    }
  }

  function playCymbal(time, gain) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 4000;
    const amp = envGain(0.12 * gain, time, 0.01, 0.05, 0.7);
    src.connect(hp);
    hp.connect(amp);
    amp.connect(music);
    src.start(time, 0.2, 0.8);
    src.stop(time + 0.85);
  }

  function playSfx(kind, time) {
    if (kind === "jackpot") {
      [523, 659, 784, 1046].forEach((freq, i) => {
        const t0 = time + i * 0.07;
        const osc = startOsc("sawtooth", freq, t0, t0 + 0.18);
        const shine = startOsc("sine", freq * 2, t0, t0 + 0.12);
        const amp = envGain(0.07, t0, 0.004, 0.03, 0.1);
        const amp2 = envGain(0.04, t0, 0.004, 0, 0.08);
        osc.connect(amp);
        shine.connect(amp2);
        amp.connect(music);
        amp2.connect(music);
      });
      return;
    }
    if (kind === "pickup") {
      const a = startOsc("sine", 880, time, time + 0.12);
      const b = startOsc("sine", 1320, time + 0.06, time + 0.18);
      const ga = envGain(0.08, time, 0.005, 0, 0.09);
      const gb = envGain(0.07, time + 0.06, 0.005, 0, 0.1);
      a.connect(ga);
      b.connect(gb);
      ga.connect(music);
      gb.connect(music);
      return;
    }
    if (kind === "hit") {
      const osc = startOsc("square", 240, time, time + 0.16);
      osc.frequency.exponentialRampToValueAtTime(90, time + 0.14);
      const amp = envGain(0.07, time, 0.004, 0, 0.14);
      osc.connect(amp);
      amp.connect(music);
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 900;
      const ng = envGain(0.08, time, 0.002, 0, 0.1);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(music);
      src.start(time, 0.4, 0.12);
      src.stop(time + 0.14);
      return;
    }
    if (kind === "crash") {
      const osc = startOsc("triangle", 96, time, time + 0.28);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.22);
      const amp = envGain(0.16, time, 0.004, 0, 0.24);
      osc.connect(amp);
      amp.connect(music);
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 300;
      const ng = envGain(0.1, time, 0.002, 0.02, 0.2);
      src.connect(hp);
      hp.connect(ng);
      ng.connect(music);
      src.start(time, 0.1, 0.24);
      src.stop(time + 0.26);
    }
  }

  function triggerSfx(kind) {
    if (muted || !kind) return false;
    playSfx(kind, ctx.currentTime);
    return true;
  }

  function triggerImpairment(name, at) {
    const windowSec = (EFFECT_WINDOWS_MS[name] || 800) / 1000;
    let t = at == null ? ctx.currentTime : at;
    if (at == null) {
      if (t < busyUntil) t = busyUntil;
      if (t > ctx.currentTime + 1.6) return false;
    } else if (t < busyUntil - 0.001) {
      return false;
    }
    const run = HANDLERS[name];
    if (!run) return false;
    busyUntil = t + windowSec * 0.85;
    run(t);
    return true;
  }

  function tapeStop(t) {
    holds.push({ start: t + 0.02, end: t + 0.46 });
    lag.delayTime.cancelScheduledValues(t);
    lag.delayTime.setValueAtTime(lag.delayTime.value || 0, t);
    lag.delayTime.linearRampToValueAtTime(0.32, t + 0.24);
    lag.delayTime.linearRampToValueAtTime(0, t + 0.7);
    filterBusyUntil = t + 0.85;
    tone.frequency.cancelScheduledValues(t);
    tone.frequency.setValueAtTime(tone.frequency.value || baseCutoff(), t);
    tone.frequency.linearRampToValueAtTime(260, t + 0.24);
    tone.frequency.linearRampToValueAtTime(baseCutoff(), t + 0.82);
    for (const item of live) {
      if (item.stopAt < t || !item.node.detune) continue;
      try {
        item.node.detune.cancelScheduledValues(t);
        item.node.detune.setValueAtTime(item.node.detune.value || 0, t);
        item.node.detune.linearRampToValueAtTime(-700, t + 0.26);
        item.node.detune.linearRampToValueAtTime(0, t + 0.64);
      } catch {
        /* oscillator already stopped */
      }
    }
  }

  function pitchWobble(t) {
    const lfo = ctx.createOscillator();
    lfo.type = "triangle";
    lfo.frequency.value = 6.4;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0.008, t);
    depth.gain.setValueAtTime(0.008, t + 0.85);
    depth.gain.linearRampToValueAtTime(0.0001, t + 1.05);
    lfo.connect(depth);
    lag.delayTime.cancelScheduledValues(t);
    lag.delayTime.setValueAtTime(0.012, t);
    depth.connect(lag.delayTime);
    const fdepth = ctx.createGain();
    fdepth.gain.setValueAtTime(700, t);
    fdepth.gain.linearRampToValueAtTime(0.0001, t + 1.05);
    lfo.connect(fdepth);
    fdepth.connect(tone.frequency);
    lfo.start(t);
    lfo.stop(t + 1.12);
    filterBusyUntil = t + 1.15;
    lag.delayTime.setValueAtTime(0, t + 1.12);
  }

  function stutter(t) {
    const slice = 0.065;
    stutterGain.gain.cancelScheduledValues(t);
    stutterGain.gain.setValueAtTime(1, t);
    for (let i = 0; i < 11; i++) {
      const drop = (i * 3) % 5 === 0 || (i * 5) % 7 === 1;
      const at = t + i * slice;
      if (!drop) continue;
      stutterGain.gain.setValueAtTime(1, at);
      stutterGain.gain.linearRampToValueAtTime(0.0001, at + 0.012);
      stutterGain.gain.setValueAtTime(0.0001, at + slice * 0.62);
      stutterGain.gain.linearRampToValueAtTime(1, at + slice * 0.78);
    }
    stutterGain.gain.setValueAtTime(1, t + 0.78);
  }

  function muffleBurst(t) {
    filterBusyUntil = t + 1.2;
    tone.frequency.cancelScheduledValues(t);
    tone.frequency.setValueAtTime(tone.frequency.value || baseCutoff(), t);
    tone.frequency.linearRampToValueAtTime(340, t + 0.16);
    tone.frequency.setValueAtTime(340, t + 0.62);
    tone.frequency.linearRampToValueAtTime(7600, t + 0.74);
    tone.frequency.linearRampToValueAtTime(baseCutoff(), t + 1.15);
    burst.gain.cancelScheduledValues(t);
    burst.gain.setValueAtTime(1, t);
    burst.gain.setValueAtTime(0.85, t + 0.16);
    burst.gain.linearRampToValueAtTime(1.35, t + 0.74);
    burst.gain.linearRampToValueAtTime(1, t + 1.05);
  }

  function bitcrush(t) {
    wet.gain.cancelScheduledValues(t);
    dry.gain.cancelScheduledValues(t);
    wet.gain.setValueAtTime(0, t);
    dry.gain.setValueAtTime(1, t);
    wet.gain.linearRampToValueAtTime(0.85, t + 0.03);
    dry.gain.linearRampToValueAtTime(0.15, t + 0.03);
    wet.gain.setValueAtTime(0.85, t + 0.78);
    dry.gain.setValueAtTime(0.15, t + 0.78);
    wet.gain.linearRampToValueAtTime(0, t + 0.9);
    dry.gain.linearRampToValueAtTime(1, t + 0.9);
  }

  const HANDLERS = { tapeStop, pitchWobble, stutter, muffleBurst, bitcrush };

  if (autoSchedule) {
    timer = setIntervalImpl(tick, SCHEDULE_MS);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer != null) clearIntervalImpl(timer);
    timer = null;
    cueId = null;
  }

  return {
    setCue,
    setIntensity,
    setMuted,
    setVolume,
    scheduleUntil,
    triggerImpairment,
    triggerSfx,
    stop,
    tick,
    get cue() {
      return cueId;
    },
    get intensity() {
      return intensity;
    },
    get muted() {
      return muted;
    },
    graph: { music, tone, crusher, dry, wet, stutter: stutterGain, burst, lag, master, verbGate, leadDelay, padBus },
  };
}

function makeNoise(ctx, sampleRate) {
  const length = Math.floor(sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

function makeImpulse(ctx, sampleRate) {
  const length = Math.floor(sampleRate * 0.45);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let seed = 0x1234abcd + channel * 97;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = (seed / 0xffffffff) * 2 - 1;
      const decay = Math.exp(-i / (sampleRate * 0.09));
      data[i] = noise * decay * (channel === 0 ? 1 : 0.85);
    }
  }
  return buffer;
}

function crushCurve(bits) {
  const size = 256;
  const curve = new Float32Array(size);
  const steps = 2 ** bits;
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}
