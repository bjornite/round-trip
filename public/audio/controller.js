/**
 * Mute, volume, cue changes, and impairment triggers.
 * The pages bind DOM; the tests drive createController with fakes.
 */

import { createEngine } from "./engine.js";
import {
  impairmentKeysFromHud,
  impairmentKeysFromPlayers,
  loadSettings,
  newImpairmentEffects,
  playerSfx,
  saveSettings,
  selectCue,
} from "./logic.js";

export function createController({
  role = "play",
  storage,
  audioContext = globalThis.AudioContext,
  createEngine: createEngineImpl = createEngine,
} = {}) {
  const settings = loadSettings(storage, role);
  let ctx = null;
  let engine = null;
  let prevKeys = [];
  let prevEffectIds = [];
  let unlocked = false;

  function remember() {
    saveSettings(storage, role, settings);
  }

  async function unlock() {
    if (!ctx) ctx = new audioContext();
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        await ctx.resume();
      } catch {
        return null;
      }
    }
    if (ctx.state !== "running") return null;
    if (!engine) {
      engine = createEngineImpl(ctx);
      engine.setVolume(settings.volume);
      engine.setMuted(settings.muted);
    }
    unlocked = true;
    return engine;
  }

  function setMuted(muted) {
    settings.muted = !!muted;
    remember();
    if (engine) engine.setMuted(settings.muted);
  }

  function setVolume(volume) {
    const next = Number(volume);
    settings.volume = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : settings.volume;
    remember();
    if (engine) engine.setVolume(settings.volume);
  }

  function toggleMuted() {
    setMuted(!settings.muted);
  }

  function effectIds(list) {
    return (list || []).map((effect) => (typeof effect === "string" ? effect : effect.id)).filter(Boolean);
  }

  function sync(state) {
    const cue = selectCue(state || {});
    const personal = role === "play";
    const nextKeys = personal
      ? impairmentKeysFromHud(state?.hud?.effects)
      : impairmentKeysFromPlayers(state?.players);
    const emerged = newImpairmentEffects(prevKeys, nextKeys);
    const sfx = personal
      ? playerSfx({
          events: state?.events,
          name: state?.meName || state?.hud?.name,
          prevEffects: prevEffectIds,
          effects: state?.hud?.effects,
        })
      : [];
    prevKeys = nextKeys;
    prevEffectIds = effectIds(state?.hud?.effects);

    if (!engine || !unlocked) return { cue, emerged, sfx, played: false };
    engine.setVolume(settings.volume);
    engine.setMuted(settings.muted);
    if (!settings.muted) {
      engine.setCue(cue.id, cue.intensity);
      for (const effect of emerged) engine.triggerImpairment(effect);
      for (const kind of sfx) engine.triggerSfx(kind);
    }
    return { cue, emerged, sfx, played: !settings.muted };
  }

  return {
    unlock,
    sync,
    setMuted,
    setVolume,
    toggleMuted,
    isUnlocked: () => unlocked,
    getSettings: () => ({ ...settings }),
    getEngine: () => engine,
  };
}

export function attachSoundtrack(role, els, deps = {}) {
  const storage = deps.storage || globalThis.localStorage;
  const controller = createController({ role, storage, ...deps });
  let last = null;

  function paint() {
    const settings = controller.getSettings();
    const unlocked = controller.isUnlocked();
    const audible = unlocked && !settings.muted;
    if (els.hint) els.hint.hidden = unlocked;
    if (els.mute) {
      els.mute.hidden = !unlocked;
      els.mute.textContent = settings.muted ? "Unmute" : "Mute";
      els.mute.setAttribute("aria-pressed", String(!settings.muted));
    }
    if (els.toggle) {
      const on = role === "host" ? !settings.muted : audible;
      els.toggle.textContent = role === "host" ? (settings.muted ? "Music off" : "Music on") : on ? "Sound on" : "Sound";
      els.toggle.setAttribute("aria-pressed", String(!settings.muted && (role === "host" ? true : audible)));
    }
    if (els.volume) {
      const show = role === "screen" ? unlocked : audible;
      els.volume.hidden = !show;
      if (globalThis.document?.activeElement !== els.volume) els.volume.value = String(settings.volume);
    }
    if (els.volumeLabel) els.volumeLabel.hidden = els.volume ? els.volume.hidden : true;
  }

  async function unlockAndSync() {
    const engine = await controller.unlock();
    if (!engine) return;
    if (last) controller.sync(last);
    paint();
  }

  async function enableFromToggle() {
    if (!controller.isUnlocked()) {
      const engine = await controller.unlock();
      if (!engine) return;
      if (controller.getSettings().muted) controller.setMuted(false);
    } else {
      controller.toggleMuted();
    }
    if (last) controller.sync(last);
    paint();
  }

  if (role === "screen") {
    const gesture = () => {
      window.removeEventListener("pointerdown", gesture);
      unlockAndSync();
    };
    window.addEventListener("pointerdown", gesture);
    els.hint?.addEventListener("click", (event) => {
      event.stopPropagation();
      unlockAndSync();
    });
    els.mute?.addEventListener("click", () => {
      controller.toggleMuted();
      if (last) controller.sync(last);
      paint();
    });
  } else if (els.toggle) {
    els.toggle.addEventListener("click", () => {
      enableFromToggle();
    });
    if (role === "play" && !controller.getSettings().muted) {
      const once = (event) => {
        if (event.target?.closest?.("#sound-toggle, #sound-volume, #volume")) return;
        unlockAndSync();
      };
      window.addEventListener("pointerdown", once, { once: true });
    }
  }

  els.volume?.addEventListener("input", () => {
    controller.setVolume(Number(els.volume.value));
    if (controller.isUnlocked() && last) controller.sync(last);
    paint();
  });

  paint();

  return {
    controller,
    sync(state) {
      last = state;
      const result = controller.sync(state);
      return result;
    },
    paint,
  };
}
