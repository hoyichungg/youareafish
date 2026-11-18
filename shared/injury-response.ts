import { getSpecies } from './ecology';
/** Gameplay units, not measured animal speeds. Species sets locomotion; size makes a bounded adjustment within that species. */
export type InjuryResponseProfile = {
  mode: 'flee' | 'defend' | 'jet'; cruiseSpeed: number; escapeSpeed: number;
  acceleration: number; turnRate: number; burstSeconds: number; recoverySeconds: number;
  cooldownSeconds: number; verticalSpeed: number;
};
const profile = (escapeSpeed: number, overrides: Partial<InjuryResponseProfile> = {}): InjuryResponseProfile => ({
  mode: 'flee', cruiseSpeed: 12, escapeSpeed, acceleration: 160, turnRate: 3,
  burstSeconds: 2.4, recoverySeconds: 3, cooldownSeconds: 7, verticalSpeed: 32, ...overrides,
});
const FISH = profile(105);
const REEF = profile(90, { turnRate: 3.6 });
const SLOW_FISH = profile(55, { acceleration: 70, turnRate: 2 });
const OPEN_WATER = profile(225, { cruiseSpeed: 28, acceleration: 200, turnRate: 2, burstSeconds: 3 });
const SHRIMP = profile(72, { cruiseSpeed: 6, acceleration: 200, turnRate: 5, burstSeconds: 1.5, verticalSpeed: 20 });
const CRAWLER = profile(4, { cruiseSpeed: 1.5, acceleration: 8, turnRate: 2, verticalSpeed: 10 });
const JELLY = profile(12, { cruiseSpeed: 3, acceleration: 10, turnRate: 0.7, verticalSpeed: 8 });
const JET = profile(150, { mode: 'jet', cruiseSpeed: 9, burstSeconds: 1.2, cooldownSeconds: 8, turnRate: 3 });
const PROFILES: Record<string, InjuryResponseProfile> = {
  'whale-shark': profile(270, { cruiseSpeed: 30, acceleration: 180, turnRate: 1.25, burstSeconds: 4, cooldownSeconds: 8, verticalSpeed: 65 }),
  'ocean-sunfish': profile(100, { acceleration: 100, turnRate: 1.8, burstSeconds: 3, cooldownSeconds: 8, verticalSpeed: 28 }),
  'bluefin-tuna': OPEN_WATER, 'mahi-mahi': OPEN_WATER, swordfish: OPEN_WATER,
  clownfish: REEF, 'blue-tang': REEF, butterflyfish: REEF, parrotfish: REEF, 'cleaner-wrasse': REEF,
  seahorse: profile(24, { acceleration: 35, turnRate: 2, verticalSpeed: 12 }),
  oarfish: SLOW_FISH, barreleye: SLOW_FISH, 'hadal-snailfish': SLOW_FISH, tripodfish: profile(42),
  'manta-ray': profile(170, { cruiseSpeed: 20, turnRate: 1.8, burstSeconds: 3 }),
  stingray: profile(95, { cruiseSpeed: 6, turnRate: 2 }),
  'blue-whale': profile(140, { cruiseSpeed: 42, acceleration: 85, turnRate: 0.7, burstSeconds: 4, cooldownSeconds: 8 }),
  'sperm-whale': profile(125, { cruiseSpeed: 42, acceleration: 85, turnRate: 0.8, burstSeconds: 4, cooldownSeconds: 8 }),
  'green-turtle': profile(65, { cruiseSpeed: 18, acceleration: 55, turnRate: 1.7, burstSeconds: 4 }),
  'giant-squid': JET, 'glass-squid': JET, 'deep-squid': JET,
  'vampire-squid': profile(35, { cruiseSpeed: 9, acceleration: 45, turnRate: 1.5 }),
  'bigfin-squid': profile(25, { cruiseSpeed: 9, acceleration: 30, turnRate: 1, verticalSpeed: 12 }),
  'dumbo-octopus': profile(28, { cruiseSpeed: 8, acceleration: 45, turnRate: 2 }),
  'reef-octopus': profile(120, { mode: 'jet', cruiseSpeed: 8, burstSeconds: 0.8, cooldownSeconds: 8 }),
  'rock-crab': profile(42, { mode: 'defend', cruiseSpeed: 8, burstSeconds: 0.95, turnRate: 4, verticalSpeed: 12 }),
  pufferfish: profile(140, { mode: 'defend', cruiseSpeed: 6, burstSeconds: 0.95, turnRate: 4 }),
  shark: profile(190, { mode: 'defend', cruiseSpeed: 75, burstSeconds: 2.7, turnRate: 2.1, verticalSpeed: 90 }),
  angler: profile(100, { mode: 'defend', cruiseSpeed: 12, burstSeconds: 1.4, turnRate: 2.1, verticalSpeed: 35 }),
  'spiny-lobster': profile(60, { cruiseSpeed: 8, burstSeconds: 1.5, turnRate: 4 }),
  'giant-isopod': profile(15, { cruiseSpeed: 8, acceleration: 25, turnRate: 2 }),
  'yellow-tang': REEF, 'moorish-idol': REEF,
  'red-lionfish': profile(65, { mode: 'defend', cruiseSpeed: 8, acceleration: 85, burstSeconds: 1.2, verticalSpeed: 24 }),
  'clown-triggerfish': profile(115, { mode: 'defend', cruiseSpeed: 12, burstSeconds: 1.3, turnRate: 3.5 }),
  'leopard-coral-grouper': profile(160, { mode: 'defend', cruiseSpeed: 14, burstSeconds: 1.7, turnRate: 2.7 }),
  'great-barracuda': profile(250, { mode: 'defend', cruiseSpeed: 32, acceleration: 240, turnRate: 2, burstSeconds: 2.5, verticalSpeed: 80 }),
  'giant-trevally': profile(235, { mode: 'defend', cruiseSpeed: 30, acceleration: 220, turnRate: 2.3, burstSeconds: 2.5, verticalSpeed: 75 }),
  'blue-shark': profile(210, { mode: 'defend', cruiseSpeed: 60, acceleration: 170, turnRate: 1.8, burstSeconds: 3, verticalSpeed: 85 }),
  'scalloped-hammerhead': profile(200, { mode: 'defend', cruiseSpeed: 55, acceleration: 165, turnRate: 1.8, burstSeconds: 2.7, verticalSpeed: 80 }),
  'tiger-shark': profile(180, { mode: 'defend', cruiseSpeed: 38, acceleration: 180, turnRate: 1.6, burstSeconds: 2.3, verticalSpeed: 75 }),
  'shortfin-mako': profile(280, { mode: 'defend', cruiseSpeed: 85, acceleration: 245, turnRate: 1.7, burstSeconds: 3, verticalSpeed: 110 }),
  'goblin-shark': profile(100, { mode: 'defend', cruiseSpeed: 18, acceleration: 90, turnRate: 1.3, burstSeconds: 1.5, verticalSpeed: 40 }),
  'bluntnose-sixgill-shark': profile(150, { mode: 'defend', cruiseSpeed: 30, acceleration: 110, turnRate: 1.3, burstSeconds: 2.3, verticalSpeed: 65 }),
  'reef-squid': JET, 'humboldt-squid': profile(210, { mode: 'jet', cruiseSpeed: 20, acceleration: 230, burstSeconds: 1.2, cooldownSeconds: 8, verticalSpeed: 65 }),
  'chambered-nautilus': profile(26, { cruiseSpeed: 6, acceleration: 30, turnRate: 1.4, verticalSpeed: 12 }),
  'japanese-spider-crab': profile(20, { mode: 'defend', cruiseSpeed: 5, acceleration: 35, turnRate: 1.8, burstSeconds: 1, verticalSpeed: 10 }),
  'orange-roughy': SLOW_FISH, sablefish: profile(145, { cruiseSpeed: 18, verticalSpeed: 50 }), grenadier: SLOW_FISH,
};
export const INJURY_RESPONSE_RULES = { warningSeconds: 0.7, recoverySpeedFraction: 0.28, obstacleLookaheadSeconds: 1.1 } as const;
export const SPERM_DEFENSE_RULES = { healthyFraction: 0.45, threatRatio: 0.65, forageReserveSeconds: 8, attackSeconds: 2.5, damage: 45, diveDistance: 360 } as const;
export function getEscapeSizeMultiplier(creature: { species?: string; size: number }): number {
  const species = getSpecies(creature.species);
  if (!species) return 1;
  return Math.max(0.85, Math.min(1.2, creature.size / ((species.sizeRange[0] + species.sizeRange[1]) / 2)));
}
export function getInjuryResponseProfile(creature: { kind: string; species?: string }): InjuryResponseProfile {
  if (creature.species && PROFILES[creature.species]) return PROFILES[creature.species];
  if (PROFILES[creature.kind]) return PROFILES[creature.kind];
  if (creature.kind === 'shrimp') return SHRIMP;
  if (creature.kind === 'jellyfish') return JELLY;
  if (creature.kind === 'starfish' || creature.kind === 'urchin' || creature.kind === 'cucumber') return CRAWLER;
  if (creature.kind === 'crab') return PROFILES['rock-crab'];
  if (creature.kind === 'octopus') return PROFILES['reef-octopus'];
  return FISH;
}
