// StylizedVehicles.js – v2.1: the five driveable stylized cars (models/stylized_*.glb). Each file faces +Z with its
// wheels as FL / FR / BL / BR parts modelled in place (no pivots) and is 6–7 m long. VehicleSystem expects a pickup-style
// rig facing +X with Wheel_FL / Wheel_FR / Wheel_RL / Wheel_RR pivots on the axles, a Body group and a Headlights group,
// so adapt() rebuilds that rig around the model:
//   • scale to a real-world length (spec.length), rotate +Z → +X
//   • re-pivot every wheel on its own centre (so it spins on the axle and the fronts steer)
//   • gather the VehicleHeadlights parts into Headlights (they glow when the lights are on)
//   • derive the driving profile – wheelbase, track, wheel radius, seat / hood cameras, door exits, lamps, trunk – from
//     the parts' real positions, so nothing is hand-tuned per car except handling and trunk size.
// They use the fleet's shared headlight pair (cfg.sharedLights) – no extra lights in the scene.
import * as THREE from 'three';
import { CRUISER } from './VehicleSystem.js';

export const STYLIZED = [
  { id: 'car2', model: './models/stylized_car2.glb', label: 'Hatchback', noun: 'boot', length: 4.3, trunkSize: 2,
    handling: { maxSpeed: 26, accel: 9.0, brake: 16, maxSteer: 0.56, steerRate: 3.0, drag: 0.26, fuelBurn: 0.28 } },
  { id: 'sedan1', model: './models/stylized_sedan1.glb', label: 'Sedan', noun: 'trunk', length: 4.9, trunkSize: 3,
    handling: { maxSpeed: 27, accel: 8.6, brake: 16, maxSteer: 0.52, steerRate: 2.8, drag: 0.25, fuelBurn: 0.3 } },
  { id: 'sportcar2', model: './models/stylized_sportcar2.glb', label: 'Sports car', noun: 'trunk', length: 4.5, trunkSize: 1,
    handling: { maxSpeed: 36, accel: 12.5, brake: 19, maxSteer: 0.5, steerRate: 3.2, drag: 0.22, fuelBurn: 0.42 } },
  { id: 'jeep2', model: './models/stylized_jeep2.glb', label: 'Jeep', noun: 'cargo bay', length: 4.4, trunkSize: 3, offroad: true,
    handling: { maxSpeed: 24, accel: 8.4, brake: 15, maxSteer: 0.58, steerRate: 2.7, drag: 0.3, roll: 1.1, fuelBurn: 0.34 } },
  { id: 'microbus4', model: './models/stylized_microbus4.glb', label: 'Microbus', noun: 'back', length: 4.9, trunkSize: 4,
    handling: { maxSpeed: 22, accel: 6.8, brake: 14, maxSteer: 0.54, steerRate: 2.4, drag: 0.32, fuelBurn: 0.33 } },
];
const WHEEL = { FL: 'Wheel_FL', FR: 'Wheel_FR', BL: 'Wheel_RL', BR: 'Wheel_RR' };

/** build the VehicleSystem rig + cfg around a loaded stylized model (scene = a fresh clone) */
export function adapt(scene, spec) {
  const root = new THREE.Group(); root.name = `Stylized_${spec.id}`;
  const body = new THREE.Group(); body.name = 'Body'; root.add(body);
  const holder = new THREE.Group(); holder.rotation.y = Math.PI / 2; body.add(holder); holder.add(scene);
  const raw = new THREE.Box3().setFromObject(scene), len = raw.max.z - raw.min.z;
  const k = spec.length / len; holder.scale.setScalar(k);
  holder.position.y = -raw.min.y * k;                                   // tyres on the ground
  root.updateMatrixWorld(true);
  const bb = (o) => new THREE.Box3().setFromObject(o);
  // wheels → pivots on their centres
  const wheels = {};
  for (const [src, dst] of Object.entries(WHEEL)) {
    const w = scene.getObjectByName(src); if (!w) continue;
    const b = bb(w), c = b.getCenter(new THREE.Vector3());
    const pivot = new THREE.Group(); pivot.name = dst; pivot.position.copy(c); root.add(pivot); root.updateMatrixWorld(true);
    pivot.attach(w);
    wheels[src] = { c, r: (b.max.y - b.min.y) / 2 };
  }
  // headlight parts → one Headlights group (separate meshes per material once GLTFLoader splits primitives)
  const lights = new THREE.Group(); lights.name = 'Headlights'; root.add(lights);
  const lensParts = []; scene.traverse((o) => { if (o.isMesh && /Headlight/i.test(o.material?.name ?? '')) lensParts.push(o); });
  root.updateMatrixWorld(true);
  for (const m of lensParts) lights.attach(m);
  root.updateMatrixWorld(true);
  const bodyBox = bb(body), lampBox = lensParts.length ? bb(lights) : null;
  const sw = scene.getObjectByName('steering_wheel'), swc = sw ? bb(sw).getCenter(new THREE.Vector3()) : new THREE.Vector3(0.3, 1.2, -0.4);
  const fl = wheels.FL?.c ?? new THREE.Vector3(1.4, 0.4, -0.8), fr = wheels.FR?.c ?? new THREE.Vector3(1.4, 0.4, 0.8);
  const rl = wheels.BL?.c ?? new THREE.Vector3(-1.4, 0.4, -0.8);
  const halfW = Math.max(Math.abs(bodyBox.min.z), Math.abs(bodyBox.max.z));
  const seatX = swc.x - 0.42;
  const cfg = {
    ...CRUISER, ...spec.handling,
    label: spec.label, noun: spec.noun, id: spec.id, siren: false, bedSacks: false, sharedLights: true, stylized: true, offroad: !!spec.offroad,
    trunkSize: spec.trunkSize,
    wheelbase: +(fl.x - rl.x).toFixed(3), track: +Math.abs(fr.z - fl.z).toFixed(3), wheelRadius: +(wheels.FL?.r ?? 0.36).toFixed(3),
    seat: new THREE.Vector3(seatX, swc.y + 0.36, swc.z), hood: new THREE.Vector3(bodyBox.max.x - 1.0, bodyBox.max.y + 0.25, 0),
    exit: new THREE.Vector3(seatX, 0, -(halfW + 1.0)), exitAlt: new THREE.Vector3(seatX, 0, halfW + 1.0),
    lamp: lampBox ? [lampBox.max.x, (lampBox.min.y + lampBox.max.y) / 2, Math.max(0.45, (lampBox.max.z - lampBox.min.z) / 2 - 0.15)] : [bodyBox.max.x, 0.75, 0.6],
    hoodX: fl.x - 0.25, trunkX: rl.x + 0.25, bodyTop: +bodyBox.max.y.toFixed(3),
  };
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { model: root, cfg };
}
