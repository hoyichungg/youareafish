import { seafloorDepth } from './ecology';
import type { Player, Vec } from './types';

// Local +X points forward and local +Y points up. Depth increases downward.
export const GIANT_SIZE = 175;
export const GIANT_SOLE_HEIGHT = 1.64 * GIANT_SIZE;
export type GiantLocomotion = {
  mode: 'grounded' | 'treading' | 'swimming';
  swim: number; // 0 upright, 1 prone
  speed: number;
  stride: number; // positive forward, negative in reverse
  lift: number; // positive rising, negative diving
};
export type GiantPose = GiantLocomotion & { bodyPitch: number; headPitch: number };
type Facing = Pick<Player, 'x' | 'y' | 'angle'>;
type Giant = Facing & Pick<Player, 'depth' | 'pitch' | 'kaiju'>;

export function idleGiant(): GiantLocomotion {
  return { mode: 'treading', swim: 0, speed: 0, stride: 0, lift: 0 };
}

/** Seabed under the center of the two soles, in simulation coordinates. */
export function giantFloorDepth(player: Facing): number {
  const forward = .31 * GIANT_SIZE;
  return seafloorDepth(player.x + Math.cos(player.angle) * forward, player.y + Math.sin(player.angle) * forward);
}

/** Absolute torso pitch and neck rotation relative to the torso, in radians. */
export function giantPose(player: Pick<Player, 'pitch' | 'kaiju'>): GiantPose {
  const motion = player.kaiju?.locomotion ?? idleGiant();
  const bodyPitch = motion.swim * (-1.17 + .6 * motion.lift);
  const aim = Math.max(-.8, Math.min(.8, player.pitch ?? 0));
  // Raise the head relative to the torso so the snout still faces forward in a swim.
  const headPitch = .5 * aim - .88 * bodyPitch;
  return { ...motion, bodyPitch, headPitch };
}

/** Transform the existing rig's mouth through the neck pivot, torso pitch and yaw. */
export function giantMouth(player: Giant): Vec {
  const { bodyPitch, headPitch } = giantPose(player);
  const neckX = .3 + .62 * Math.cos(headPitch) - .015 * Math.sin(headPitch);
  const neckY = 1.1 + .62 * Math.sin(headPitch) + .015 * Math.cos(headPitch);
  const forward = GIANT_SIZE * (neckX * Math.cos(bodyPitch) - neckY * Math.sin(bodyPitch));
  const up = GIANT_SIZE * (neckX * Math.sin(bodyPitch) + neckY * Math.cos(bodyPitch));
  return { x: player.x + Math.cos(player.angle) * forward, y: player.y + Math.sin(player.angle) * forward, depth: (player.depth ?? 40) - up };
}
