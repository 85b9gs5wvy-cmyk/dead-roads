// Settings.js – Phase 8: player preferences shared by the Main Menu, the Pause / Settings menu and the game.
// Pure JS (no Three.js) so the Main Menu can use it before the engine loads. Stored in localStorage next to
// the Main Menu's quality / controls choice.
// v1.5.6: render distance (metres) lives here too — 60–300, 110 on touch, 240 on desktop.
// v1.5.7: desktop OS user agents (Windows / macOS / Linux) count as keyboard & mouse even with a touchscreen.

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
  debugHud: false,    // v2.5: the green "DEV · GOD · STAMINA · GHOST" strip – off in normal play (Pause → Display, or ?debug in the URL)
  daySpeed: 1,        // v2.6: day / night cycle speed multiplier (0.25 – 4; 1 = a 10-minute day)
  motion: true,       // v3.0.7: camera lean when strafing + flinch when hit (turn off if it makes you queasy)
};

export const DAY_SPEED_MIN = 0.25;
export const DAY_SPEED_MAX = 4;
export const DAY_SPEED_STEP = 0.25;
/** v2.6: a safe day / night speed (bad or missing values → 1) */
export function clampDaySpeed(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(Math.min(DAY_SPEED_MAX, Math.max(DAY_SPEED_MIN, n)) / DAY_SPEED_STEP) * DAY_SPEED_STEP;
}

/** v2.5: debug overlays on? (setting, or `?debug` / `#debug` in the page URL) */
export function debugHudOn(s) {
  const url = typeof location !== 'undefined' ? `${location.search}${location.hash}` : '';
  return !!s?.debugHud || /[?&#]debug\b/.test(url);
}

const MOBILE_UA = /Android|iPhone|iPad|iPod|Windows Phone|Mobi/i;

/**
 * v1.5.7: a laptop / desktop OS (Windows, macOS, Linux) – even one with a touchscreen.
 * Excludes Android (its UA says "Linux"), Windows Phone, and iPadOS in desktop mode
 * (Safari on iPad reports "Macintosh"; real Macs have no touch points).
 */
export function isDesktopOS(nav = (typeof navigator !== 'undefined' ? navigator : null)) {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  if (nav.userAgentData?.mobile === true) return false;
  if (MOBILE_UA.test(ua)) return false;
  if (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return false;   // iPadOS "Request Desktop Website"
  return /Windows|Macintosh|Linux/i.test(ua);
}

/** v1.5.7: phones / tablets – the devices that get the mobile memory caps whatever the control scheme. */
export function isMobileDevice(nav = (typeof navigator !== 'undefined' ? navigator : null)) {
  if (!nav || isDesktopOS(nav)) return false;
  return (nav.maxTouchPoints ?? 0) > 0 || MOBILE_UA.test(nav.userAgent || '');
}

export function isTouchDevice() {
  if (typeof window === 'undefined') return false;
  if (isDesktopOS()) return false;   // v1.5.7: touchscreen laptops default to keyboard & mouse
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
  s.daySpeed = clampDaySpeed(raw.daySpeed ?? 1);
  return s;
}

/** merge `patch` into the stored settings (keeps keys other screens own, e.g. quality / controls) */
export function saveSettings(patch) {
  const s = { ...loadSettings(), ...patch };
  if ('renderDistance' in patch) s.renderDistance = clampRenderDistance(patch.renderDistance);
  if ('daySpeed' in patch) s.daySpeed = clampDaySpeed(patch.daySpeed);
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode */ }
  return s;
}
