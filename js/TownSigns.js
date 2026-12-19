// v2.5 – painted sign faces: the town welcome boards (Millbrook, Oakridge, Pine Creek) and the quarantine-rim notices.
// The boards were plain coloured boxes – from the road they read as a blank dark-blue / green billboard. Each now gets a
// small canvas texture (512 × 196, ~0.4 MB of GPU memory each, created once and shared by both faces): a border, "WELCOME
// TO", the town name and a line under it, weathered with a few streaks. Colour map → SRGBColorSpace (albedo), as the
// project's sRGB / linear rule requires. Without a 2D canvas (tests, very old browsers) the plain board comes back.
import * as THREE from 'three';

const cache = new Map();

function face({ name, sub, bg, fg, edge, top = 'WELCOME TO' }) {
  const key = `${top}|${name}|${sub}|${bg}|${fg}`;
  if (cache.has(key)) return cache.get(key);
  let tex = null;
  try {
    const c = document.createElement('canvas'); c.width = 512; c.height = 196;
    const g = c.getContext('2d');
    if (g && typeof g.fillText === 'function') {
      const W = c.width, H = c.height, hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
      g.fillStyle = hex(bg); g.fillRect(0, 0, W, H);
      g.strokeStyle = hex(fg); g.lineWidth = 6; g.strokeRect(12, 12, W - 24, H - 24);
      g.lineWidth = 2; g.strokeRect(22, 22, W - 44, H - 44);
      g.fillStyle = hex(fg); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '600 24px Georgia, "Times New Roman", serif'; g.fillText(top, W / 2, 52);
      let size = 72; g.font = `700 ${size}px Georgia, "Times New Roman", serif`;
      while (g.measureText(name.toUpperCase()).width > W - 90 && size > 36) { size -= 4; g.font = `700 ${size}px Georgia, "Times New Roman", serif`; }
      g.fillText(name.toUpperCase(), W / 2, 106);
      g.font = 'italic 22px Georgia, "Times New Roman", serif'; g.fillText(sub, W / 2, 156);
      // weathering: faint vertical drip streaks and a darker lower edge
      for (let i = 0; i < 26; i++) {
        const x = 20 + ((i * 97) % (W - 40)), h = 30 + ((i * 53) % 90);
        g.fillStyle = `rgba(20,16,12,${0.04 + (i % 5) * 0.012})`; g.fillRect(x, 24 + (i % 4) * 10, 2 + (i % 3), h);
      }
      const gr = g.createLinearGradient(0, H * 0.7, 0, H); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(30,24,16,0.28)');
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    }
  } catch { tex = null; }
  const front = tex ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, name: `TownSign_${name}` }) : null;
  const side = new THREE.MeshStandardMaterial({ color: edge ?? bg, roughness: 0.8 });
  const out = { front, side };
  cache.set(key, out);
  return out;
}

/** materials for a BoxGeometry whose big faces are ±Z (box order: +x, −x, +y, −y, +z, −z) */
export function signMaterialsZ(opts) { const { front, side } = face(opts); return front ? [side, side, side, side, front, front] : side; }
/** …whose big faces are ±X */
export function signMaterialsX(opts) { const { front, side } = face(opts); return front ? [front, front, side, side, side, side] : side; }
