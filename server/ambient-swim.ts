import type { Species } from '../shared/ecology.ts';
import { WORLD, type Food } from '../shared/types.ts';

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

// No new random draws during a tick: adding an idle fish must not affect weather or encounters.
function phaseOf(id: string): number {
  let seed = 0;
  for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
  return seed * 2.3999632297 % (2 * Math.PI);
}

function cruiseSpeed(species: Species): number {
  if (species.id === 'seahorse') return 13;
  if (species.kind === 'shrimp') return 21;
  if (species.kind === 'pufferfish') return 24;
  if (species.kind === 'ray') return 36;
  if (species.locomotion === 'cruise') return species.sizeRange[0] > 80 ? 42 : 52;
  return species.schooling ? 43 : 34;
}

/** Steering for free-swimming animals only. Attacks, escapes and migration take priority. */
export function ambientSwim(food: Food, species: Species, others: readonly Food[], time: number, dt: number) {
  const angle = food.angle ?? 0, phase = phaseOf(food.id);
  const depth = food.depth ?? 260;
  const beat = Math.sin(time * 1.7 + phase);
  const speed = cruiseSpeed(species) * (1 + 0.13 * beat + 0.06 * Math.cos(time * 0.65 + phase));
  const turn = (0.39 * Math.cos(time * 0.62 + phase) + 0.14 * beat) * dt;
  let heading = angle + turn;
  let vertical = Math.sin(time * 0.86 + phase) * 0.23 * speed;

  if (species.schooling) {
    let count = 0, dx = 0, dy = 0, dz = 0, alignX = 0, alignY = 0, avoidX = 0, avoidY = 0;
    for (const other of others) {
      if (other === food || other.species !== food.species || other.kind === 'meat') continue;
      const x = other.x - food.x, y = other.y - food.y, z = (other.depth ?? 260) - depth;
      const squared = x * x + y * y + z * z;
      if (squared > 240 ** 2) continue;
      const gap = Math.sqrt(squared);
      const personalSpace = Math.max(38, (food.size + other.size) * 1.7);
      if (gap < personalSpace) {
        const push = (1 - gap / personalSpace) / Math.max(1, gap);
        avoidX -= x * push;
        avoidY -= y * push;
      }
      dx += x; dy += y; dz += z;
      alignX += Math.cos(other.angle ?? angle);
      alignY += Math.sin(other.angle ?? angle);
      count++;
    }
    if (count) {
      // Keep forward momentum when the group turns. Near neighbours part, stragglers rejoin.
      const x = Math.cos(heading) + (alignX * 0.48 + dx / 185) / count + 1.45 * avoidX;
      const y = Math.sin(heading) + (alignY * 0.48 + dy / 185) / count + 1.45 * avoidY;
      const desired = Math.atan2(y, x);
      const correction = Math.atan2(Math.sin(desired - heading), Math.cos(desired - heading));
      heading += correction * (1 - Math.exp(-4 * dt));
      vertical = clamp(vertical + dz * 0.26 / count, speed * 0.28);
    } else vertical = 0; // A solitary schooling fish holds its depth band.
  }

  // Begin the turn before the fish touches the world border.
  const reach = 90 + food.size;
  const edgeX = Math.max(0, reach - food.x) - Math.max(0, reach - WORLD.width + food.x);
  const edgeY = Math.max(0, reach - food.y) - Math.max(0, reach - WORLD.height + food.y);
  if (edgeX || edgeY) heading = Math.atan2(Math.sin(heading) + edgeY / 32, Math.cos(heading) + edgeX / 32);
  const delta = Math.atan2(Math.sin(heading - angle), Math.cos(heading - angle));
  food.angle = angle + clamp(delta, dt * 1.65);
  return { speed, vertical };
}
