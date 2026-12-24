// FeelFX.js – v3.0.7 (Phase C6): how a hit, a kill and getting hurt feel.
//
//   Hit markers   – a small X flashes on the crosshair when your shot or swing lands: white for a body hit, gold for a
//                   headshot, a bigger red X (and a dull "confirm" thump) for a kill. Only your own hits (not a
//                   follower's, a trap's, fire or the car).
//   Hurt arcs     – a red arc on a ring round the screen centre points to whatever hurt you; it keeps pointing at the
//                   spot as you turn and fades in about a second. Up to 4 at once (pooled DOM, no canvas).
//   Flinch        – being hit rolls the camera a little away from the blow and nods it down (controller.flinch()).
//   Lean          – strafing tilts the camera a touch into the turn (FirstPersonController), more when sprinting.
// Lean and flinch follow the "Camera lean & flinch" setting (Settings.motion). Nothing here is saved.

export const FEEL = { arcs: 4, arcLife: 1.1, markLife: 0.2, killLife: 0.32 };

/** pure: the angle (radians, 0 = straight ahead, + = to the right) of world point `from` seen from `p` facing `yaw`
 *  (FirstPersonController convention: forward = (−sin yaw, −cos yaw)) */
export function relAngle(from, p, yaw) {
  const dx = from.x - p.x, dz = from.z - p.z;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  return Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
}

/** pure: which hit marker a damage call earns. Returns null for hits that aren't the player's own. */
export function markFor({ kind = 'bullet', byNpc = null, head = false, killed = false } = {}) {
  if (byNpc) return null;
  if (!['bullet', 'buckshot', 'melee', 'heavy', 'explosive'].includes(kind)) return null;
  return killed ? 'kill' : head ? 'head' : 'hit';
}

const CSS = `
#fx-mark { position: fixed; left: 50%; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; pointer-events: none; z-index: 7; opacity: 0; }
#fx-mark i { position: absolute; left: 50%; top: 50%; width: 2px; height: 7px; margin: -3.5px 0 0 -1px; background: #f2ede2; box-shadow: 0 0 2px rgba(0,0,0,.8); }
#fx-mark i:nth-child(1) { transform: rotate(45deg) translateY(-8px); } #fx-mark i:nth-child(2) { transform: rotate(135deg) translateY(-8px); }
#fx-mark i:nth-child(3) { transform: rotate(225deg) translateY(-8px); } #fx-mark i:nth-child(4) { transform: rotate(315deg) translateY(-8px); }
#fx-mark.head i { background: #ffd25a; } #fx-mark.kill i { background: #ff3b2f; height: 9px; margin-top: -4.5px; }
#fx-mark.kill { width: 30px; height: 30px; margin: -15px 0 0 -15px; }
.fx-arc { position: fixed; left: 50%; top: 50%; width: 220px; height: 220px; margin: -110px 0 0 -110px; pointer-events: none; z-index: 6; opacity: 0; }
.fx-arc::before { content: ''; position: absolute; left: 50%; top: 0; width: 70px; height: 26px; margin-left: -35px;
  border-top: 5px solid rgba(220,30,20,.85); border-radius: 50% 50% 0 0 / 100% 100% 0 0; filter: drop-shadow(0 0 4px rgba(255,20,10,.6)); }
body.touch .fx-arc { width: 180px; height: 180px; margin: -90px 0 0 -90px; }
`;

export class FeelFX {
  constructor({ doc = typeof document !== 'undefined' ? document : null } = {}) {
    this.doc = doc; this.arcs = []; this.markT = 0; this.markLife = FEEL.markLife;
    if (!doc?.createElement) return;
    try { const st = doc.createElement('style'); st.textContent = CSS; doc.head.appendChild(st); } catch { /* tests */ }
    this.mark = doc.createElement('div'); this.mark.id = 'fx-mark'; this.mark.innerHTML = '<i></i><i></i><i></i><i></i>'; doc.body.appendChild(this.mark);
    for (let i = 0; i < FEEL.arcs; i++) { const el = doc.createElement('div'); el.className = 'fx-arc'; doc.body.appendChild(el); this.arcs.push({ el, t: 0, from: null }); }
  }

  /** a hit marker: 'hit' | 'head' | 'kill' */
  hit(kind) {
    if (!kind || !this.mark) return;
    this.mark.className = kind === 'hit' ? '' : kind;
    this.markLife = kind === 'kill' ? FEEL.killLife : FEEL.markLife; this.markT = this.markLife;
  }

  /** a red arc toward world point `from` ({x, z}) */
  hurt(from) {
    if (!from || !this.arcs.length) return;
    const a = this.arcs.find((q) => q.t <= 0) ?? this.arcs.reduce((m, q) => (q.t < m.t ? q : m));
    a.from = { x: from.x, z: from.z }; a.t = FEEL.arcLife;
  }

  /** per frame: p = player position, yaw = controller yaw */
  update(dt, p, yaw) {
    if (this.mark) {
      if (this.markT > 0) {
        this.markT = Math.max(0, this.markT - dt); const k = this.markT / this.markLife;
        this.mark.style.opacity = k.toFixed(3); this.mark.style.transform = `scale(${(1.25 - 0.25 * k).toFixed(3)})`;
      } else if (this.mark.style.opacity !== '0') this.mark.style.opacity = '0';
    }
    for (const a of this.arcs) {
      if (a.t <= 0) { if (a.el.style.opacity !== '0') a.el.style.opacity = '0'; continue; }
      a.t = Math.max(0, a.t - dt);
      const ang = relAngle(a.from, p, yaw);
      a.el.style.transform = `rotate(${(ang * 180 / Math.PI).toFixed(1)}deg)`;
      a.el.style.opacity = Math.min(1, (a.t / FEEL.arcLife) * 1.6).toFixed(3);
    }
  }
}
