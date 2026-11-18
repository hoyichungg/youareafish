import { seafloorDepth } from '../shared/ecology';
import type { Vec } from '../shared/types';
import { SHARK_MODEL_BOUNDS } from './shark-shapes';

type SharkEntity = Vec & {id: string; angle: number; size: number; species?: string};
export type SharkSwimmingProfile = {
  cruiseHz: number; burstHz: number; bodyAmplitude: number; tailAmplitude: number;
  turnFlex: number; maxBank: number; glide: number;
};
export type SharkSwimmingPose = {
  phase: number; effort: number; speed: number; yawRate: number; pitch: number; bank: number;
  bodyAmplitude: number; tailAmplitude: number; finAngle: number; turn: number;
};
const PROFILES: Readonly<Record<string, SharkSwimmingProfile>> = {
  shark: {cruiseHz: .55, burstHz: 1.5, bodyAmplitude: .065, tailAmplitude: .32, turnFlex: .75, maxBank: .2, glide: .3},
  'reef-shark': {cruiseHz: .65, burstHz: 1.75, bodyAmplitude: .055, tailAmplitude: .31, turnFlex: .7, maxBank: .2, glide: .25},
  'blue-shark': {cruiseHz: .45, burstHz: 1.25, bodyAmplitude: .08, tailAmplitude: .29, turnFlex: .9, maxBank: .22, glide: .7},
  'shortfin-mako': {cruiseHz: .85, burstHz: 2.15, bodyAmplitude: .025, tailAmplitude: .23, turnFlex: .42, maxBank: .2, glide: .2},
  'tiger-shark': {cruiseHz: .36, burstHz: 1.15, bodyAmplitude: .075, tailAmplitude: .37, turnFlex: .8, maxBank: .18, glide: .4},
  'scalloped-hammerhead': {cruiseHz: .5, burstHz: 1.35, bodyAmplitude: .055, tailAmplitude: .3, turnFlex: .65, maxBank: .28, glide: .35},
  'goblin-shark': {cruiseHz: .22, burstHz: .7, bodyAmplitude: .095, tailAmplitude: .32, turnFlex: .95, maxBank: .12, glide: .45},
  'bluntnose-sixgill-shark': {cruiseHz: .28, burstHz: .85, bodyAmplitude: .1, tailAmplitude: .42, turnFlex: .9, maxBank: .15, glide: .4},
  'whale-shark': {cruiseHz: .25, burstHz: .85, bodyAmplitude: .07, tailAmplitude: .36, turnFlex: .6, maxBank: .14, glide: .65},
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const finite = (value: number, fallback = 0) => Number.isFinite(value) ? value : fallback;
export function getSharkSwimmingProfile(species?: string): SharkSwimmingProfile {
  return species && Object.hasOwn(PROFILES, species) ? PROFILES[species] : PROFILES.shark;
}
type Sample = {
  species?: string; x: number; y: number; depth: number; angle: number; at: number; stale: number;
  vx: number; vy: number; vd: number; targetX: number; targetY: number; targetD: number;
  yawRate: number; targetYaw: number; acceleration: number; targetAcceleration: number; previousSpeed: number;
  phase: number;
};

/** Motion follows received travel and turns; labels such as chasing never manufacture thrust. */
export class SharkMotionTracker {
  private readonly samples = new Map<string, Sample>();

  update(entity: SharkEntity, snapshotTime: number, dtSeconds: number): SharkSwimmingPose {
    const dt = clamp(finite(dtSeconds), 0, .1), depth = finite(entity.depth ?? 260, 260);
    const x = finite(entity.x), y = finite(entity.y), angle = finite(entity.angle), at = finite(snapshotTime);
    let sample = this.samples.get(entity.id);
    if (!sample || sample.species !== entity.species) {
      const seed = [...entity.id].reduce((sum, character) => sum+character.charCodeAt(0), 0);
      sample = {species: entity.species, x, y, depth, angle, at, stale: 0, vx: 0, vy: 0, vd: 0, targetX: 0, targetY: 0, targetD: 0, yawRate: 0, targetYaw: 0, acceleration: 0, targetAcceleration: 0, previousSpeed: 0, phase: seed*.37};
      this.samples.set(entity.id, sample);
    } else if (at !== sample.at) {
      const elapsed = at-sample.at, distance = Math.hypot(x-sample.x, y-sample.y, depth-sample.depth);
      const valid = elapsed > 0 && elapsed <= 1 && distance <= 600;
      const measuredSpeed = valid ? Math.min(600, distance/elapsed) : 0;
      const normalizer = valid && distance > 0 ? measuredSpeed/distance : 0;
      sample.targetX = (x-sample.x)*normalizer; sample.targetY = (y-sample.y)*normalizer; sample.targetD = (depth-sample.depth)*normalizer;
      sample.targetYaw = valid ? clamp(wrap(angle-sample.angle)/elapsed, -4, 4) : 0;
      sample.targetAcceleration = valid ? clamp((measuredSpeed-sample.previousSpeed)/elapsed, -600, 600) : 0;
      sample.previousSpeed = measuredSpeed;
      sample.x = x; sample.y = y; sample.depth = depth; sample.angle = angle; sample.at = at; sample.stale = 0;
    }
    sample.stale += dt;
    const live = sample.stale <= .35, blend = 1-Math.exp(-dt*7);
    sample.vx += ((live ? sample.targetX : 0)-sample.vx)*blend;
    sample.vy += ((live ? sample.targetY : 0)-sample.vy)*blend;
    sample.vd += ((live ? sample.targetD : 0)-sample.vd)*blend;
    sample.yawRate += ((live ? sample.targetYaw : 0)-sample.yawRate)*blend;
    sample.acceleration += ((live ? sample.targetAcceleration : 0)-sample.acceleration)*blend;
    const speed = Math.hypot(sample.vx, sample.vy, sample.vd), profile = getSharkSwimmingProfile(entity.species);
    const referenceSpeed = Math.max(110, finite(entity.size, 50)*2.4);
    const effort = clamp(speed/referenceSpeed + Math.max(0, sample.acceleration)/600*.12, 0, 1);
    const moving = clamp(speed/35, 0, 1), coast = clamp(-sample.acceleration/120, 0, 1)*moving*profile.glide;
    sample.phase += dt*Math.PI*2*(.12+(profile.cruiseHz-.12)*moving+(profile.burstHz-profile.cruiseHz)*effort);
    const pitch = speed > 2 ? clamp(-Math.atan2(sample.vd, Math.hypot(sample.vx, sample.vy)), -Math.PI/3, Math.PI/3) : 0;
    return {
      phase: sample.phase, effort, speed, yawRate: sample.yawRate, pitch,
      bank: clamp(sample.yawRate*.2*moving, -profile.maxBank, profile.maxBank),
      bodyAmplitude: (.003+profile.bodyAmplitude*(.12+.88*effort))*(1-coast*.55),
      tailAmplitude: (.025+profile.tailAmplitude*(.15+.85*effort))*(1-coast*.4),
      // Pectorals trim pitch and lift rather than flapping with the propulsion phase.
      finAngle: clamp(pitch*.09-effort*.025, -.12, .12),
      turn: clamp(sample.yawRate*profile.turnFlex, -1, 1)*moving,
    };
  }

  retain(ids: ReadonlySet<string>): void { for (const id of this.samples.keys()) if (!ids.has(id)) this.samples.delete(id); }
  clear(): void { this.samples.clear(); }
}

export type SharkAnimationRig = {deform(pose: {phase: number; bodyAmplitude: number; tailAmplitude: number; finAngle: number; turn: number}): void; setJawPose(open: number): void; resetDeformation?(): void};
export function animateSharkRig(rig: SharkAnimationRig, pose: SharkSwimmingPose, jawOpen?: number): void {
  rig.deform(pose);
  if(jawOpen !== undefined)rig.setJawPose(clamp(finite(jawOpen), 0, 1));
}

/** Reduce visual banking/trajectory pitch near terrain without moving the animal's centre. */
export function limitSharkOrientation(entity: Vec & {size: number; angle: number}, requested: {pitch: number; bank: number}, options: {playable?: boolean; preservePitch?: boolean} = {}): {pitch: number; bank: number} {
  const pitch = clamp(finite(requested.pitch), -Math.PI/2, Math.PI/2), bank = clamp(finite(requested.bank), -.3, .3);
  if (!Number.isFinite(entity.size) || entity.size <= 0) return {pitch: options.preservePitch ? pitch : 0, bank: 0};
  const bounds=options.playable?SHARK_MODEL_BOUNDS.playable:SHARK_MODEL_BOUNDS.npc;
  const yaw = finite(entity.angle), c = Math.cos(yaw), s = Math.sin(yaw), depth = entity.depth ?? 260;
  const legal = (factor: number) => {
    const p = options.preservePitch ? pitch : pitch*factor, b = bank*factor, cp = Math.cos(p), sp = Math.sin(p), cb = Math.cos(b), sb = Math.sin(b);
    for (const x of [bounds.min[0], 0, bounds.max[0]]) for (const y of [bounds.min[1], bounds.max[1]]) for (const z of [bounds.min[2], 0, bounds.max[2]]) {
      const px = x*cp-y*sp, py = x*sp+y*cp, up = py*cb-z*sb, side = py*sb+z*cb;
      const wx = entity.x+(px*c-side*s)*entity.size, wy = entity.y+(px*s+side*c)*entity.size;
      if (depth-up*entity.size > seafloorDepth(wx, wy)-.5) return false;
    }
    return true;
  };
  let factor = 1;
  if (!legal(1)) {
    let low = 0, high = 1;
    if (legal(0)) for (let i=0; i<9; i++) { const mid = (low+high)/2; if (legal(mid)) low = mid; else high = mid; }
    factor = low;
  }
  return {pitch: options.preservePitch ? pitch : pitch*factor, bank: bank*factor};
}
