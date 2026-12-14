// Settings.js – Phase 8: player preferences shared by the Main Menu, the Pause / Settings menu and the game.
// Pure JS (no Three.js) so the Main Menu can use it before the engine loads. Stored in localStorage next to
// the Main Menu's quality / controls choice.

export const SETTINGS_KEY = 'deadroads.settings.v1';

export const DEFAULTS = {
  master: 0.9,        // 0..1
  sfx: 1.0,           // 0..1 – weapons, impacts, zombies
  ambience: 1.0,      // 0..1 – wind, drones, distant horror, rain
  sensitivity: 1.0,   // look-speed multiplier (0.3..2.5)
  invertY: false,
  fov: 72,            // degrees, 60..90
};

export function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}

/** merge `patch` into the stored settings (keeps keys other screens own, e.g. quality / controls) */
export function saveSettings(patch) {
  const s = { ...loadSettings(), ...patch };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode */ }
  return s;
}
