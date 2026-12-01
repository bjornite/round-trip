/**
 * Render a cue with OfflineAudioContext. Used by the headless demo script.
 * Scheduling is done up front; the context then renders the buffer in one pass.
 */

import { createEngine } from "./engine.js";

export async function renderCue(kind, seconds = 20) {
  const rate = 44100;
  const length = Math.ceil(rate * seconds);
  const ctx = new OfflineAudioContext(2, length, rate);
  const engine = createEngine(ctx, { autoSchedule: false });
  engine.setMuted(false);
  engine.setVolume(0.9);

  if (kind === "lobby") {
    engine.setCue("lobby", 0.45);
    engine.scheduleUntil(seconds);
  } else if (kind === "round") {
    engine.setCue("round", 0.45);
    engine.scheduleUntil(10);
    engine.setIntensity(0.96);
    engine.scheduleUntil(seconds);
  } else if (kind === "sting") {
    engine.setCue("sting", 1);
    engine.scheduleUntil(seconds);
  } else if (kind === "impairments") {
    engine.setCue("round", 0.72);
    const marks = [
      [2.0, "tapeStop"],
      [5.2, "pitchWobble"],
      [8.4, "stutter"],
      [11.6, "muffleBurst"],
      [15.0, "bitcrush"],
    ];
    for (const [time, name] of marks) {
      engine.scheduleUntil(time);
      engine.triggerImpairment(name, time);
    }
    engine.scheduleUntil(seconds);
  } else {
    throw new Error(`unknown cue ${kind}`);
  }

  const rendered = await ctx.startRendering();
  const wav = encodeWav(rendered);
  const stats = measure(rendered);
  return { wav, ...stats, seconds, rate, kind };
}

export function encodeWav(audioBuffer) {
  const channels = audioBuffer.numberOfChannels;
  const rate = audioBuffer.sampleRate;
  const frames = audioBuffer.length;
  const data = new Int16Array(frames * channels);
  const inputs = [];
  for (let channel = 0; channel < channels; channel++) inputs.push(audioBuffer.getChannelData(channel));
  for (let i = 0; i < frames; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, inputs[channel][i] || 0));
      data[i * channels + channel] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
  }
  const buffer = new ArrayBuffer(44 + data.byteLength);
  const view = new DataView(buffer);
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + data.byteLength, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, data.byteLength, true);
  new Uint8Array(buffer, 44).set(new Uint8Array(data.buffer));
  return buffer;
}

function measure(audioBuffer) {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  let n = 0;
  const rate = audioBuffer.sampleRate;
  const windows = [];
  let windowSum = 0;
  let windowN = 0;
  const data = audioBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const value = data[i];
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    if (abs >= 0.99) clipped += 1;
    sum += value * value;
    windowSum += value * value;
    n += 1;
    windowN += 1;
    if (windowN >= rate) {
      windows.push(Number(Math.sqrt(windowSum / windowN).toFixed(3)));
      windowSum = 0;
      windowN = 0;
    }
  }
  if (windowN) windows.push(Number(Math.sqrt(windowSum / windowN).toFixed(3)));
  return { peak, rms: Math.sqrt(sum / Math.max(1, n)), clipped, windows };
}

function writeString(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
