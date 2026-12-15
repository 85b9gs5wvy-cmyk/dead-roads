// Settings.js – Phase 8: player preferences shared by the Main Menu, the Pause / Settings menu and the game.
// Pure JS (no Three.js) so the Main Menu can use it before the engine loads. Stored in localStorage next to
// the Main Menu's quality / controls choice.
// v1.5.6: render distance (metres) lives here too — 60–300, 110 on touch, 240 on desktop.

export const SETTINGS_KEY = 'deadroads.settings.v1';

export const RENDER_MIN = 60;
export const RENDER_MAX = 300;
export const RENDER_STEP = 10;

export const DEFAULTS = {
  master: 0.9,        // 0..1
  sfx: 1.0,           // 0..1 – weapons, impacts, zombies
  ambience: 1.0,      // 0..1 – wind, drones, distant horror, rain
  sensitivity: 1.0,   // look-speed multiplier (0.3..2.5)
  invertY: false,
  fov: 72,            // degrees, 60..90
  controls: 'auto',
};

export function isTouchDevice() {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  const noHover = window.matchMedia?.('(hover: none)').matches;
  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return !!(coarse || (noHover && touch));
}

export function defaultRenderDistance() {
  return isTouchDevice() ? 110 : 240;
}

export function clampRenderDistance(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return defaultRenderDistance();
  return Math.round(Math.min(RENDER_MAX, Math.max(RENDER_MIN, n)));
}

export function loadSettings() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch { raw = {}; }
  const touch = isTouchDevice();
  const s = { ...DEFAULTS, ...raw };
  if (typeof raw.qualityScale !== 'number') {
    const map = { ultralow: 15, low: touch ? 15 : 35, medium: 60, high: 100 };
    s.qualityScale = map[raw.quality] ?? (touch ? 15 : 100);
  }
  s.qualityScale = Math.max(0, Math.min(100, Number(s.qualityScale) || 0));
  s.renderDistance = (typeof raw.renderDistance === 'number') ? clampRenderDistance(raw.renderDistance) : defaultRenderDistance();
  return s;
}

/** merge `patch` into the stored settings (keeps keys other screens own, e.g. quality / controls) */
export function saveSettings(patch) {
  const s = { ...loadSettings(), ...patch };
  if ('renderDistance' in patch) s.renderDistance = clampRenderDistance(patch.renderDistance);
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode */ }
  return s;
}
