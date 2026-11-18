import type { Boat, Player, Vec } from './types';

export const SURFACE_HUNT_RULES = {
  birdMinSize: 28, boatMinSize: 46, birdHp: 12, birdSize: 18, birdValue: 5,
  birdLeapImpulse: 260, airborneHeadAngle: Math.PI / 3, maximumBirds: 8, birdRespawnSeconds: 18,
  maximumBoats: 6, maximumCastaways: 12, rockingSeconds: 0.5, capsizingSeconds: 1.2,
  crewLaunchAt: 0.35, capsizedSeconds: 25, hullHalfLength: 100, hullHalfWidth: 37, hullBottomDepth: 21,
  minimumRamUpSpeed: 110, castawayHp: 18, castawaySize: 18, castawayValue: 8,
  castawayGravity: 220, castawayLaunchSpeed: 95, castawayLaunchUp: 70, castawaySwimSpeed: 20,
  castawayFloatDepth: 10, castawayLifetime: 60,
} as const;
export const canHuntBirds = (player: Pick<Player, 'size'>): boolean => player.size >= SURFACE_HUNT_RULES.birdMinSize;
export const canCapsizeBoats = (player: Pick<Player, 'size'>): boolean => player.size >= SURFACE_HUNT_RULES.boatMinSize;

/** Positive roll is around the boat's local long (+X) axis. */
export function getBoatRoll(boat: Pick<Boat, 'state' | 'age' | 'rollDirection'>): number {
  const sign = boat.rollDirection ?? 1;
  if (boat.state === 'rocking') return sign * 0.28 * Math.sin(Math.min(1, boat.age / SURFACE_HUNT_RULES.rockingSeconds) * Math.PI);
  if (boat.state === 'capsizing') return sign * Math.PI * Math.min(1, boat.age / SURFACE_HUNT_RULES.capsizingSeconds);
  return boat.state === 'capsized' ? sign * Math.PI : 0;
}

/** Chest anchor of the existing fisherman at boat-local (-7, +59, 0). */
export function getBoatCrewPosition(boat: Boat): Vec {
  const roll = getBoatRoll(boat), side = 59 * Math.sin(roll);
  return { x: boat.x - 7 * Math.cos(boat.angle) - side * Math.sin(boat.angle), y: boat.y - 7 * Math.sin(boat.angle) + side * Math.cos(boat.angle), depth: (boat.depth ?? 0) - 59 * Math.cos(roll) };
}

export function getBoatCrewLaunchVelocity(boat: Boat): Vec {
  const side = (boat.rollDirection ?? 1) * SURFACE_HUNT_RULES.castawayLaunchSpeed;
  return { x: -Math.sin(boat.angle) * side, y: Math.cos(boat.angle) * side, depth: -SURFACE_HUNT_RULES.castawayLaunchUp };
}

/** A real upward crossing of the underside, using the boat's rotated hull footprint. */
export function intersectsBoatUnderside(boat: Boat, previous: Vec, next: Vec, size: number): boolean {
  const plane = SURFACE_HUNT_RULES.hullBottomDepth + size * 0.55;
  const from = previous.depth ?? 260, to = next.depth ?? 260;
  if (from <= plane || to > plane || to >= from) return false;
  const t = (from - plane) / (from - to), dx = previous.x + (next.x - previous.x) * t - boat.x, dy = previous.y + (next.y - previous.y) * t - boat.y;
  const forward = dx * Math.cos(boat.angle) + dy * Math.sin(boat.angle), side = -dx * Math.sin(boat.angle) + dy * Math.cos(boat.angle);
  return Math.abs(forward) <= SURFACE_HUNT_RULES.hullHalfLength + size * 0.35 && Math.abs(side) <= SURFACE_HUNT_RULES.hullHalfWidth + size * 0.35;
}

/** Aim the head within a cone around flight velocity; this never changes the ballistic velocity. */
export function getAirborneBiteHeading(velocity: Vec, requested?: Vec): Vec {
  const normalize = (point: Vec): Vec => { const length = Math.hypot(point.x, point.y, point.depth ?? 0) || 1; return { x: point.x / length, y: point.y / length, depth: (point.depth ?? 0) / length }; };
  const forward = normalize(velocity);
  if (!requested || Math.hypot(requested.x, requested.y, requested.depth ?? 0) < 1e-8) return forward;
  const aim = normalize(requested), dot = forward.x * aim.x + forward.y * aim.y + forward.depth! * aim.depth!, cosine = Math.cos(SURFACE_HUNT_RULES.airborneHeadAngle);
  if (dot >= cosine) return aim;
  let perpendicular = { x: aim.x - forward.x * dot, y: aim.y - forward.y * dot, depth: aim.depth! - forward.depth! * dot };
  if (Math.hypot(perpendicular.x, perpendicular.y, perpendicular.depth) < 1e-8) perpendicular = Math.abs(forward.depth!) < 0.9 ? { x: -forward.y, y: forward.x, depth: 0 } : { x: 1, y: 0, depth: 0 };
  const side = normalize(perpendicular), sine = Math.sin(SURFACE_HUNT_RULES.airborneHeadAngle);
  return { x: forward.x * cosine + side.x * sine, y: forward.y * cosine + side.y * sine, depth: forward.depth! * cosine + side.depth! * sine };
}
