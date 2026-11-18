import { seafloorDepth } from './ecology';
import type { InkCloud, Vec } from './types';
import { isSightBlocked } from './visibility';

export const BIOLUMINESCENCE_RULES = {
  maxCreatures: 24,
  maxOrgans: 192,
  fadeStart: 900,
  maxDistance: 1350,
  terrainStep: 30,
} as const;

/** Model-local coordinates: +X is the head, +Y is up, Z is lateral. */
export type BioluminescentOrgan = {
  x: number; y: number; z: number;
  radius: number; haloRadius: number;
  attachment?: 'arms';
};
export type BioluminescenceProfile = {
  color: string;
  organs: readonly BioluminescentOrgan[];
  threatenedOnly?: boolean;
  source: string;
};

function photophoreRows(height: number, width: number): BioluminescentOrgan[] {
  return [-1, 1].flatMap(side => Array.from({length: 7}, (_, i) => {
    const x = -.64 + i * .19, y = -height * .64;
    return {x, y, z: side * (width * Math.sqrt(1 - x*x - .64**2) + .012), radius: .044, haloRadius: .24};
  }));
}

// Organ placement and restrained glow are visual approximations, not extra animal lights.
const PROFILES: Readonly<Record<string, BioluminescenceProfile>> = {
  lanternfish: {
    color: '#79dfff', organs: photophoreRows(.45, .37),
    source: 'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/northern-lampfish',
  },
  'deep-shrimp': {
    color: '#7fceff',
    organs: Array.from({length: 6}, (_, i) => ({x: Math.cos(i*.3)*.65, y: Math.sin(i*.3)*.45-.22, z: 0, radius: .05, haloRadius: .25})),
    source: 'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/midwater-shrimp',
  },
  angler: {
    color: '#a6efff', organs: [{x: 1.25, y: .95, z: 0, radius: .15, haloRadius: .68}],
    source: 'https://www.mbari.org/news/amazing-black-sea-devil-anglerfish-observed-in-monterey-bay/',
  },
  viperfish: {
    color: '#82d7fb', organs: photophoreRows(.45, .37),
    source: 'https://www.mbari.org/animal/pacific-viperfish/',
  },
  dragonfish: {
    color: '#91d9f7', organs: [...photophoreRows(.27, .24), {x: 1.25, y: -.57, z: 0, radius: .055, haloRadius: .38}],
    source: 'https://www.mbari.org/animal/dragonfish/',
  },
  'vampire-squid': {
    color: '#83c4ff', threatenedOnly: true,
    organs: Array.from({length: 8}, (_, i) => {
      const a = i / 8 * Math.PI * 2;
      return {x: 1.3 + 1.45*.6, y: -1.45*.15 + Math.cos(a)*.95, z: Math.sin(a+.15)*.95, radius: .052, haloRadius: .3, attachment: 'arms' as const};
    }),
    source: 'https://www.mbari.org/animal/vampire-squid/',
  },
};

export function getBioluminescenceProfile(entity: {species?: string; kind?: string}): BioluminescenceProfile | undefined {
  if (entity.kind === 'meat') return undefined;
  const id = entity.species ?? (entity.kind === 'angler' ? 'angler' : '');
  return Object.hasOwn(PROFILES, id) ? PROFILES[id] : undefined;
}

/** This affects display only: no perception, damage, spawning or habitat changes. */
export function bioluminescenceStrength(entity: {species?: string; kind?: string; lastHitAt?: number; behavior?: {state: string}}, time: number): number {
  const profile = getBioluminescenceProfile(entity);
  if (!profile) return 0;
  const recentHit = entity.lastHitAt !== undefined && time >= entity.lastHitAt && time - entity.lastHitAt < 3;
  const threatened = recentHit || ['fleeing', 'warning', 'attacking'].includes(entity.behavior?.state ?? '');
  if (profile.threatenedOnly && !threatened) return 0;
  return profile.threatenedOnly ? .65 + .35 * Math.sin(time * 6)**2 : .92 + .08 * Math.sin(time * 1.4)**2;
}

/** Same full 3D fog path for cores and halos; ink has no close-sense exception. */
export function bioluminescenceVisibility(viewer: Vec, organ: Vec, clouds: readonly InkCloud[] = [], fogDensity = .0008): number {
  const fromDepth = viewer.depth ?? 260, toDepth = organ.depth ?? 260;
  if (![viewer.x, viewer.y, fromDepth, organ.x, organ.y, toDepth, fogDensity].every(Number.isFinite)) return 0;
  const distance = Math.hypot(viewer.x-organ.x, viewer.y-organ.y, fromDepth-toDepth);
  if (distance >= BIOLUMINESCENCE_RULES.maxDistance || isSightBlocked(viewer, organ, clouds)) return 0;
  const steps = Math.max(1, Math.ceil(distance / BIOLUMINESCENCE_RULES.terrainStep));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (fromDepth+(toDepth-fromDepth)*t >= seafloorDepth(viewer.x+(organ.x-viewer.x)*t, viewer.y+(organ.y-viewer.y)*t)) return 0;
  }
  const t = Math.min(1, Math.max(0, (distance - BIOLUMINESCENCE_RULES.fadeStart) / (BIOLUMINESCENCE_RULES.maxDistance-BIOLUMINESCENCE_RULES.fadeStart)));
  const fade = 1-t*t*(3-2*t);
  return fade * Math.exp(-(distance**2) * Math.max(0, fogDensity)**2);
}
