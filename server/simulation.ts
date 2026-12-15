import { CHALLENGES } from '../shared/challenges.ts';
import { ADAPTATION_RULES, canChooseAdaptation, getAdaptation } from '../shared/adaptations.ts';
import { createRunChallenges, recordChallengeMeal, advanceRunChallenges } from './run-challenges.ts';
import { KaijuEncounter } from './kaiju.ts';
import { KAIJU_RULES, getPlayerMaxHp } from '../shared/kaiju.ts';
import { WORLD, STAGES, PALETTE, PLAYER_MAX_HP, HAZARD_RETRIEVE_SECONDS, SEAGULL_CARRY_ANIMATION_SECONDS, NET_CAUGHT_ANIMATION_SECONDS, getStage, type Player, type Food, type Predator, type Hazard, type InputState, type OceanEvent, type RoomSnapshot, type Vec, type Seagull, type InkCloud, type Boat, type Castaway, type MealEvent, type NPCTargetKind } from '../shared/types.ts';
import { DEFAULT_FISH_ID, getPlayableFish } from '../shared/playable-fish.ts';
import { INJURY_RESPONSE_RULES, SPERM_DEFENSE_RULES, getEscapeSizeMultiplier, getInjuryResponseProfile, type InjuryResponseProfile } from '../shared/injury-response.ts';
import { DEEP_PREDATOR_RULES, getDeepPredatorProfile, getDeepPredatorDamage } from '../shared/deep-predators.ts';
import { getProactivePredatorProfile, canProactivelyHuntPlayer } from '../shared/proactive-predators.ts';
import { getFoodWebProfile, getEffectiveFoodWebSize, canPreyOn, selectPrey } from '../shared/food-web.ts';
import { BLOOD_SCENT_RULES, canSmellBlood, hasBleedingWound, isBloodScentHunter, type BloodScent } from '../shared/blood-scent.ts';
import { BITE_GEOMETRY, canBiteTarget, validBiteTargetId } from '../shared/combat.ts';
import { canEatMeat, canBiteMeat, canTakeHookBait, canBiteHookBait, getHookBaitTarget, isFoodInteractionPathClear } from '../shared/food-interaction.ts';
import { advanceOceanCurrent, getPlayerCurrent, type OceanCurrentField } from '../shared/ocean-current.ts';
import { FEEDING_EVENT_RULES, isFeedingShoalSpecies } from '../shared/feeding-event.ts';
import { INK_RULES, inkRadiusAtAge, isSightBlocked, segmentIntersectsSphere } from '../shared/visibility.ts';
import { SQUID_RULES, isTentacleSquid, getSquidTentacleRoots, getSquidTentaclePose, getSquidTentacleReach, isSquidTentaclePathClear } from '../shared/squid.ts';
import { NET_RULES, getNetRadiusAtDepth, getNetScale, isInsideNet } from '../shared/net.ts';
import { SURFACE_HUNT_RULES, canHuntBirds, canCapsizeBoats, getBoatCrewPosition, getBoatCrewLaunchVelocity, intersectsBoatUnderside, getAirborneBiteHeading } from '../shared/surface-hunt.ts';
import { OCEAN_MAX_DEPTH, NURSERY_BOUNDS, SPECIES, getSpecies, getZone, seafloorDepth, playerSeafloorLimit, type Species } from '../shared/ecology.ts';
import { ambientSwim } from './ambient-swim.ts';

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const SURFACE_DEPTH = 20;
const MAX_DEPTH = OCEAN_MAX_DEPTH;
const SPAWN_DEPTH = 260;
const depthOf = (entity: Vec) => entity.depth ?? SPAWN_DEPTH;
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, depthOf(a) - depthOf(b));
const nurseryDistance = (x: number, y: number) => Math.hypot(Math.max(NURSERY_BOUNDS.minX - x, 0, x - NURSERY_BOUNDS.maxX), Math.max(NURSERY_BOUNDS.minY - y, 0, y - NURSERY_BOUNDS.maxY));
export const FISHING_RULES = {
  reelingSeconds: 2.4, slackSeconds: 1.6, maximumSeconds: 18,
  strainToSnap: 100, slackBoostStrainPerSecond: 46,
  reelingStaminaPerSecond: 46, slackStaminaPerSecond: 28,
  recoveryPerSecond: 24, maximumHazards: 8,
} as const;
export const LEAP_RULES = { cost: 18, cooldown: 3, gravity: 260, gullChance: 0.28, gullRange: 600, gullSpeed: 600, gullWarning: 0.25, gullMaxPreySize: 28 } as const;
export const SEAGULL_STRUGGLE_RULES = { seconds: 8, progressPerSecond: 36, staminaPerSecond: 30, recoveryPerSecond: 28, recoverAt: 20 } as const;
export const PREY_RULES = { warningSeconds: 0.7, attackSeconds: 0.25, recoverySeconds: 3, damage: 12, octopusJetSeconds: 0.8, octopusJetSpeed: 120, fishFleeSpeed: 58, shrimpFleeSpeed: 38 } as const;
export const COMBAT_RULES = { cooldown: 0.6, baseDamage: 10, damagePerStage: 4, facingDot: BITE_GEOMETRY.facingDot, meatSeconds: 25, creatureBudget: 180 } as const;
export const ECOLOGY_RULES = { initialPrey: 75, streamSeconds: 2, nearRadius: 900, localTarget: 12, spawnMin: 1200, spawnMax: 1600, recycleDistance: 2200, recentSeconds: 10, rareMaximum: 8, rarePerSpecies: 2, rareCooldown: 60 } as const;
export const DIVE_RULES = { surfaceDepth: 8, breathingSeconds: 8, foragingSeconds: 25, whaleVerticalSpeed: 90, turtleVerticalSpeed: 42, jetSeconds: 1.2, jetCooldown: 8 } as const;
// Full rotating model envelopes, including tall banners and long animated tails.
const EXTENDED_BODY_RADIUS: Readonly<Record<string, number>> = {
  'yellow-tang': 1.7, 'moorish-idol': 2.55, 'orange-roughy': 1.8, 'giant-trevally': 1.9,
  'chambered-nautilus': 1.55, 'leopard-coral-grouper': 1.85, 'great-barracuda': 2.1,
  grenadier: 2.5, sablefish: 2.05,
};
export function creatureFloorClearance(species: Species, size: number): number {
  if (species.benthic) return 8;
  if (EXTENDED_BODY_RADIUS[species.id]) return size * EXTENDED_BODY_RADIUS[species.id];
  if (species.predator === 'shark') return size * .9;
  if (species.id === 'whale-shark') return size * 1.9;
  if (species.id === 'ocean-sunfish') return size * 1.8;
  // Reserve the whole pitching silhouette before diving, so surfacing never needs a corrective teleport.
  if (species.locomotion === 'dive-cycle') return size * (species.kind === 'whale' ? 2.1 : 1.4);
  return species.id === 'bigfin-squid' ? size * 3.6 : species.id === 'giant-phantom-jelly' ? size * 3.2 : Math.max(8, size * 0.55);
}
const BODY_FLOOR_DIRECTIONS = Array.from({ length: 16 }, (_, index) => ({ x: Math.cos(index * Math.PI / 8), y: Math.sin(index * Math.PI / 8) }));
export function creatureSeafloorLimit(species: Species, size: number, x: number, y: number): number {
  let floor = seafloorDepth(x, y);
  if (species.locomotion === 'dive-cycle' || isTentacleSquid(species.id) || species.id === 'whale-shark' || species.id === 'ocean-sunfish' || EXTENDED_BODY_RADIUS[species.id] || species.predator === 'shark') {
    const radius = size * (EXTENDED_BODY_RADIUS[species.id] ?? (isTentacleSquid(species.id) ? 3 : species.predator === 'shark' ? 2.2 : species.kind === 'whale' ? 2.1 : species.locomotion === 'dive-cycle' ? 1.4 : 2));
    // The orientation-independent footprint stays valid while yaw, pitch and tail motion change.
    for (const fraction of [0.5, 1]) for (const direction of BODY_FLOOR_DIRECTIONS) {
      floor = Math.min(floor, seafloorDepth(x + direction.x * radius * fraction, y + direction.y * radius * fraction));
    }
  }
  return floor - creatureFloorClearance(species, size);
}
const EVENT_KINDS = ['calm', 'current', 'feeding', 'fishing'] as const;
const EVENT_TEXT = {
  calm: ['平靜海域', '咬倒獵物、吃下肉塊，慢慢長成大魚。'],
  current: ['洋流來襲', '水流會輕推魚身，正常游動即可逆流前進。'],
  feeding: ['海洋盛宴', '適合當地水層的小型獵物正成群聚集，探索周邊、咬倒後吃肉！'],
  fishing: ['漁船經過', '漁網正在收攏，遠離魚鉤與網具。'],
} as const;

export type ProgressReward = { playerId: string; runId: string; sequence: number; coins: number; xp: number };
type Creature = Food | Predator;
type Threat = Player | Creature;
type InjuryResponse = { startedAt: number; recoveryUntil: number; sourceId: string | null; sourceKind: NPCTargetKind; awayAngle: number; speed: number; profile: InjuryResponseProfile; hit: boolean; diveEscape?: boolean; diveTarget?: number; alertOnly?: boolean };
type DeepHunt = { phase: 'warning' | 'attacking' | 'recovering'; remaining: number; targetId: string | null; direction: Vec; hit: boolean };
type FoodHunt = { phase: 'warning' | 'chasing' | 'striking' | 'recovering' | 'sated'; remaining: number; targetId: string | null; targetKind: 'food' | 'predator' | null; elapsed: number; hit: boolean };
type ProactiveHunt = { phase: 'chasing' | 'warning' | 'striking' | 'recovering'; remaining: number; targetId: string | null; direction: Vec; hit: boolean };

export class OceanSimulation {
  readonly kaiju: KaijuEncounter;
  readonly players = new Map<string, Player>();
  readonly foods: Food[] = [];
  readonly predators: Predator[] = [];
  readonly hazards: Hazard[] = [];
  readonly seagulls: Seagull[] = [];
  readonly inkClouds: InkCloud[] = [];
  readonly boats: Boat[] = [];
  readonly castaways: Castaway[] = [];
  private nextGullAt = SURFACE_HUNT_RULES.birdRespawnSeconds as number;
  private gullHomes = new Map<string, Vec>();
  private inkCooldowns = new Map<string, number>();
  private netEnclosures = new Map<string, Set<string>>();
  private netHauls = new Map<string, Map<string, Vec>>();
  private rewards: ProgressReward[] = [];
  private runs = new Map<string, { id: string; sequence: number }>();
  private inputs = new Map<string, InputState & { updated: number }>();
  private sequence = 0;
  private eventSequence = 0;
  private foodClock = 0;
  private forageClock = 0;
  private streamCursor = 0;
  private feedingNextAt = new Map<string, number>();
  private habitatSites = new Map<string, Vec[]>();
  private entityBirths = new Map<string, number>();
  private rareNextAt = new Map<string, number>();
  private jetNextAt = new Map<string, number>();
  private injuryResponses = new Map<string, InjuryResponse>();
  private escapeRoutes = new Map<string, { angle: number; until: number }>();
  private deepHunts = new Map<string, DeepHunt>();
  private foodHunts = new Map<string, FoodHunt>();
  private preyAlerts = new Map<string, { hunterId: string; at: number; nextAt: number }>();
  private nextForageScan = new Map<string, number>();
  private npcSatedUntil = new Map<string, number>();
  private proactiveHunts = new Map<string, ProactiveHunt>();
  private bloodScents = new Map<string, BloodScent>();
  private scentSearches = new Map<string, { mark: BloodScent; remaining: number; arrived: number }>();
  private scentVisits = new Map<string, number>();
  private nextDiveSearch = new Map<string, number>();
  private nextCastAt: number;
  private fishingSessions = new Map<string, { initialDepth: number; lineLength: number; exhausted: boolean }>();
  private seagullClocks = new Map<string, number>();
  private weatherSequence = 0;
  private currentField: OceanCurrentField = { event: { x: 0, y: 0 }, wind: { x: 0, y: 0 } };
  tick = 0;
  time = 0;
  event: OceanEvent;
  weather: NonNullable<RoomSnapshot['weather']>;

  constructor(readonly room: string, readonly publicRoom: boolean, private random: () => number = Math.random) {
    this.kaiju = new KaijuEncounter(random);
    this.event = this.makeEvent('calm');
    this.weather = this.makeWeather('clear');
    const creatures = SPECIES.filter(species => !species.predator && !species.rarity);
    for (let i = 0; i < ECOLOGY_RULES.initialPrey; i++) this.foods.push(this.makeFood(creatures[i % creatures.length]));
    for (let i = 0; i < 5; i++) {
      const species = getSpecies(i > 2 ? 'angler' : 'shark')!;
      const size = species.sizeRange[0] + this.random() * (species.sizeRange[1] - species.sizeRange[0]);
      const maxHp = Math.ceil(size * 1.4);
      this.predators.push({ id: `predator-${i}`, ...this.habitatPosition(species, 500), species: species.id, angle: this.random() * Math.PI * 2, size, kind: species.predator!, hp: maxHp, maxHp });
    }
    for (let i = 0; i < 4; i++) this.seagulls.push({ id: `gull-${i}`, x: 430 + i * 770, y: 450 + this.random() * 1200, depth: -80 - this.random() * 100, angle: this.random() * Math.PI * 2, state: 'circling', targetId: null, size: SURFACE_HUNT_RULES.birdSize, hp: SURFACE_HUNT_RULES.birdHp, maxHp: SURFACE_HUNT_RULES.birdHp });
    this.nextCastAt = 1 + this.random() * 2;
  }

  private makeEvent(kind: OceanEvent['kind']): OceanEvent {
    const angle = this.random() * Math.PI * 2;
    return { kind, title: EVENT_TEXT[kind][0], description: EVENT_TEXT[kind][1], remaining: kind === 'calm' ? 38 : 30, direction: { x: Math.cos(angle), y: Math.sin(angle), depth: 0 } };
  }

  private makeWeather(kind: NonNullable<RoomSnapshot['weather']>['kind']): NonNullable<RoomSnapshot['weather']> {
    const angle = this.random() * Math.PI * 2;
    return { kind, remaining: kind === 'clear' ? 55 : kind === 'overcast' ? 35 : 30, intensity: kind === 'clear' ? 0 : kind === 'overcast' ? 0.35 : 1, direction: { x: Math.cos(angle), y: Math.sin(angle), depth: 0 } };
  }

  private get daylight(): number { return 0.5 + 0.5 * Math.cos(this.time * Math.PI * 2 / 240); }

  private speciesBand(species: Species): readonly [number, number] {
    if (!species.migrates || !species.dayDepth || !species.nightDepth) return [species.minDepth, species.maxDepth];
    const day = this.daylight;
    return [species.nightDepth[0] + (species.dayDepth[0] - species.nightDepth[0]) * day, species.nightDepth[1] + (species.dayDepth[1] - species.nightDepth[1]) * day];
  }

  private habitatPosition(species: Species, nurseryBuffer = 0): Vec {
    const band = this.speciesBand(species);
    const candidate = (x: number, y: number): Vec | null => {
      if (nurseryBuffer > 0 && nurseryDistance(x, y) < nurseryBuffer) return null;
      const floor = creatureSeafloorLimit(species, species.sizeRange[1], x, y);
      if (species.benthic) return floor >= species.minDepth && floor <= species.maxDepth ? { x, y, depth: floor } : null;
      const high = Math.min(band[1], floor);
      return high >= band[0] ? { x, y, depth: band[0] + this.random() * (high - band[0]) } : null;
    };
    for (let i = 0; i < 30; i++) {
      const position = candidate(70 + this.random() * (WORLD.width - 140), 100 + this.random() * (WORLD.height - 200));
      if (position) return position;
    }
    // A bounded, cached atlas avoids a full-world search for narrow bottom habitats.
    let sites = this.habitatSites.get(species.id);
    if (!sites) {
      sites = [];
      const consider = (x: number, y: number) => {
        const floor = creatureSeafloorLimit(species, species.sizeRange[1], x, y);
        if (floor >= species.minDepth && (!species.benthic || floor <= species.maxDepth)) sites!.push({ x, y });
      };
      for (let ix = 0; ix < 64; ix++) for (let iy = 0; iy < 42; iy++) consider(100 + ix * (WORLD.width - 200) / 63, 100 + iy * (WORLD.height - 200) / 41);
      for (let x = 100; x <= 3000; x += 160) for (let y = 100; y <= 2200; y += 160) consider(x, y);
      this.habitatSites.set(species.id, sites);
    }
    const start = Math.floor(this.random() * sites.length);
    for (let i = 0; i < sites.length; i++) {
      const site = sites[(start + i) % sites.length], position = candidate(site.x, site.y);
      if (position) return position;
    }
    throw new Error(`No valid habitat for ${species.id}`);
  }

  private makeFood(preferred?: Species, at?: Vec, initial?: { size: number; angle: number }): Food {
    const ordinary = SPECIES.filter(entry => !entry.predator && !entry.rarity);
    const species = preferred ?? ordinary[Math.floor(this.random() * ordinary.length)];
    const size = initial?.size ?? species.sizeRange[0] + this.random() * (species.sizeRange[1] - species.sizeRange[0]);
    const nurseryBuffer = size > 100 ? 700 : size >= STAGES[0].size || species.toxic || !species.edible ? 220 : 0;
    let position = at ?? this.habitatPosition(species, nurseryBuffer);
    if (species.schooling && !at) {
      const sibling = this.foods.find(food => food.species === species.id);
      if (sibling) {
        const x = clamp(sibling.x + (this.random() - 0.5) * 140, 70, WORLD.width - 70), y = clamp(sibling.y + (this.random() - 0.5) * 140, 100, WORLD.height - 100);
        const depth = clamp(depthOf(sibling) + (this.random() - 0.5) * 36, species.minDepth, species.maxDepth);
        if (depth <= seafloorDepth(x, y) - 8 && (nurseryBuffer === 0 || nurseryDistance(x, y) >= nurseryBuffer)) position = { x, y, depth };
      }
    }
    const maxHp = Math.max(6, Math.ceil(size * 0.6 * (species.healthMultiplier ?? 1)));
    const food: Food = { id: `food-${++this.sequence}`, ...position, kind: species.kind, species: species.id, value: species.value, size, hp: maxHp, maxHp, angle: initial?.angle ?? this.random() * Math.PI * 2, pitch: 0, behavior: { state: 'idle', remaining: 0, targetId: null } };
    this.entityBirths.set(food.id, this.time);
    return food;
  }

  get populationCount(): number { return this.foods.length + this.predators.length + this.castaways.length + this.boats.filter(boat => !boat.crewReleased).length; }

  private foodCapacity(): number { return Math.max(0, COMBAT_RULES.creatureBudget - this.predators.length - this.castaways.length - this.boats.filter(boat => !boat.crewReleased).length); }

  private recyclable(creature: Food | Predator): boolean {
    if (creature.kind === 'meat' || this.time - (creature.lastHitAt ?? -Infinity) < ECOLOGY_RULES.recentSeconds || this.time - (this.entityBirths.get(creature.id) ?? -Infinity) < ECOLOGY_RULES.recentSeconds) return false;
    if ('behavior' in creature && creature.behavior?.targetId) return false;
    if ('diveState' in creature && (creature.diveState?.phase === 'ascending' || creature.diveState?.phase === 'breathing')) return false;
    for (const player of this.players.values()) {
      if (distance(creature, player) < ECOLOGY_RULES.recycleDistance + creature.size) return false;
      const input = this.inputs.get(player.id);
      if (input?.biteTargetId === creature.id && this.time - input.updated <= 0.6) return false;
    }
    return true;
  }

  private reserveCreatureSlot(): boolean {
    if (this.populationCount < COMBAT_RULES.creatureBudget) return true;
    const viewers = [...this.players.values()];
    const removable = [...this.foods, ...this.predators].filter(creature => this.recyclable(creature));
    removable.sort((a, b) => Math.min(...viewers.map(player => distance(b, player))) - Math.min(...viewers.map(player => distance(a, player))));
    const creature = removable[0];
    if (!creature) return false;
    const preyIndex = this.foods.findIndex(food => food.id === creature.id);
    if (preyIndex >= 0) this.foods.splice(preyIndex, 1);
    else this.predators.splice(this.predators.findIndex(predator => predator.id === creature.id), 1);
    if (getSpecies(creature.species)?.rarity) this.rareNextAt.set(creature.species!, this.time + ECOLOGY_RULES.rareCooldown);
    this.entityBirths.delete(creature.id);
    return true;
  }

  private streamPosition(species: Species, player: Player): Vec | null {
    const band = this.speciesBand(species), viewers = [...this.players.values()];
    const body = species.sizeRange[1];
    const buffer = species.predator ? 500 : body > 100 ? 700 : body >= STAGES[0].size || species.toxic || !species.edible ? 220 : 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = player.angle + (attempt < 10 ? (this.random() - 0.5) * 2.4 : this.random() * Math.PI * 2);
      const radius = ECOLOGY_RULES.spawnMin + this.random() * (ECOLOGY_RULES.spawnMax - ECOLOGY_RULES.spawnMin);
      const x = player.x + Math.cos(angle) * radius, y = player.y + Math.sin(angle) * radius;
      if (x < 70 + body || x > WORLD.width - 70 - body || y < 100 + body || y > WORLD.height - 100 - body || nurseryDistance(x, y) < buffer) continue;
      const floor = creatureSeafloorLimit(species, body, x, y);
      let depth: number;
      if (species.benthic) {
        if (floor < band[0] || floor > band[1] || Math.abs(floor - depthOf(player)) > 320) continue;
        depth = floor;
      } else {
        const low = Math.max(band[0], depthOf(player) - 240), high = Math.min(band[1], floor, depthOf(player) + 240);
        if (high < low) continue;
        depth = low + this.random() * (high - low);
      }
      const position = { x, y, depth };
      if (viewers.some(viewer => distance(viewer, position) < ECOLOGY_RULES.nearRadius + body)) continue;
      return position;
    }
    return null;
  }

  private streamEcology(): void {
    const active = [...this.players.values()].filter(player => this.freeForNet(player));
    for (const id of this.feedingNextAt.keys()) if (!this.players.has(id) || this.event.kind !== 'feeding') this.feedingNextAt.delete(id);
    if (!active.length) return;
    const start = this.streamCursor++ % active.length;
    for (let index = 0; index < active.length; index++) {
      const player = active[(start + index) % active.length];
      if (this.event.kind === 'feeding' && this.streamFeedingShoal(player)) continue;
      const nearby = [...this.foods, ...this.predators].filter(creature => distance(player, creature) < ECOLOGY_RULES.nearRadius);
      const queued = [...this.foods, ...this.predators].filter(creature => distance(player, creature) < ECOLOGY_RULES.spawnMax + 300);
      const desired = this.event.kind === 'feeding' ? 16 : ECOLOGY_RULES.localTarget;
      if (nearby.length >= desired || queued.length >= desired + 4) continue;
      const suitable = SPECIES.filter(species => {
        const band = this.speciesBand(species);
        return depthOf(player) + 320 >= band[0] && depthOf(player) - 320 <= band[1];
      });
      for (let count = 0; count < Math.min(2, desired + 4 - queued.length); count++) {
        const rare = this.foods.filter(food => food.kind !== 'meat' && getSpecies(food.species)?.rarity);
        const rareOptions = rare.length < ECOLOGY_RULES.rareMaximum ? suitable.filter(species => species.rarity && (this.rareNextAt.get(species.id) ?? 0) <= this.time && rare.filter(food => food.species === species.id).length < ECOLOGY_RULES.rarePerSpecies) : [];
        const wantRare = rareOptions.length > 0 && this.random() < (depthOf(player) >= 1200 ? 0.18 : 0.05);
        const predatorsNear = this.predators.filter(predator => distance(predator, player) < 1900).length;
        const predatorLimit = Math.max(5, active.length * 2);
        const replaceablePredator = this.predators.find(predator => this.recyclable(predator));
        let options = wantRare ? rareOptions : suitable.filter(species => !species.rarity && (!species.predator || (predatorsNear < 2 && (this.predators.length < predatorLimit || !!replaceablePredator))));
        // Keep a few affordable prey in every layer, even when the room already contains large animals.
        if (!wantRare && queued.filter(creature => creature.size < player.size && !getSpecies(creature.species)?.toxic).length < 4) {
          const small = options.filter(species => !species.predator && species.sizeRange[0] < player.size && !species.toxic);
          if (small.length) options = small;
        }
        if (!options.length) break;
        const offset = Math.floor(this.random() * options.length);
        for (let attempt = 0; attempt < Math.min(8, options.length); attempt++) {
          const species = options[(offset + attempt) % options.length], position = this.streamPosition(species, player);
          if (!position) continue;
          // Old predators elsewhere cannot permanently occupy every predator slot.
          // Replacement is only committed after a legal, out-of-view spawn was found.
          if (species.predator && this.predators.length >= predatorLimit) {
            if (!replaceablePredator || !this.recyclable(replaceablePredator)) continue;
            this.removeCreature(replaceablePredator);
          }
          if (!this.reserveCreatureSlot()) continue;
          // Recycling can retire the same rare species; its replacement must also wait out the cooldown.
          if (species.rarity && (this.rareNextAt.get(species.id) ?? 0) > this.time) continue;
          if (species.predator) {
            const size = species.sizeRange[0] + this.random() * (species.sizeRange[1] - species.sizeRange[0]);
            const maxHp = Math.ceil(size * 1.4 * (species.healthMultiplier ?? 1));
            const predator: Predator = { id: `predator-${++this.sequence}`, ...position, kind: species.predator, species: species.id, size, hp: maxHp, maxHp, angle: this.random() * Math.PI * 2 };
            this.predators.push(predator); this.entityBirths.set(predator.id, this.time); queued.push(predator);
          } else {
            const food = this.makeFood(species, position); this.foods.push(food); queued.push(food);
            if (species.rarity) this.rareNextAt.set(species.id, this.time + ECOLOGY_RULES.rareCooldown);
          }
          break;
        }
      }
    }
  }

  /** A small, coherent group appears outside every player's view, never by moving existing prey. */
  private streamFeedingShoal(player: Player): boolean {
    if ((this.feedingNextAt.get(player.id) ?? 0) > this.time) return false;
    const viewers = [...this.players.values()];
    const queued = [...this.foods, ...this.predators].filter(creature => distance(player, creature) < ECOLOGY_RULES.spawnMax + 300).length;
    if (queued >= FEEDING_EVENT_RULES.localLimit) return false;
    this.feedingNextAt.set(player.id, this.time + FEEDING_EVENT_RULES.cooldownSeconds);
    const options = SPECIES.filter(species => {
      const band = this.speciesBand(species);
      return isFeedingShoalSpecies(species) && depthOf(player) + 240 >= band[0] && depthOf(player) - 240 <= band[1];
    });
    // Prefer shrimp, then schooling fish; do not fabricate shrimp in unsuitable deep water.
    const priority = (species: Species) => species.kind === 'shrimp' ? 0 : species.schooling ? 1 : 2;
    const offset = options.length ? Math.floor(this.random() * options.length) : 0;
    const ordered = [...options.slice(offset), ...options.slice(0, offset)].sort((a, b) => priority(a) - priority(b));
    for (const species of ordered) {
      const center = this.streamPosition(species, player);
      if (!center) continue;
      const band = this.speciesBand(species), positions: Vec[] = [];
      for (let member = 0; member < Math.min(FEEDING_EVENT_RULES.shoalSize, FEEDING_EVENT_RULES.localLimit - queued); member++) {
        const x = center.x + (member % 2 ? 1 : -1) * FEEDING_EVENT_RULES.spread;
        const y = center.y + (member < 2 ? -1 : 1) * FEEDING_EVENT_RULES.spread;
        const body = species.sizeRange[1], floor = creatureSeafloorLimit(species, body, x, y);
        const nurseryBuffer = body >= STAGES[0].size ? 220 : 0;
        const depth = species.benthic ? floor : Math.min(floor, clamp(depthOf(center) + (member % 2 ? 8 : -8), band[0], band[1]));
        const position = { x, y, depth }, radius = Math.hypot(x - player.x, y - player.y);
        if (x < 70 + body || x > WORLD.width - 70 - body || y < 100 + body || y > WORLD.height - 100 - body
          || nurseryDistance(x, y) < nurseryBuffer || depth < band[0] || depth > band[1] || Math.abs(depth - depthOf(player)) > 320
          || radius < ECOLOGY_RULES.spawnMin || radius > ECOLOGY_RULES.spawnMax
          || viewers.some(viewer => distance(viewer, position) < ECOLOGY_RULES.nearRadius + body)) continue;
        positions.push(position);
      }
      // Keep the encounter a group even when a steep slope clips some candidate positions.
      if (positions.length < 2) continue;
      let spawned = 0;
      for (const position of positions) {
        if (!this.reserveCreatureSlot()) break;
        const food = this.makeFood(species, position);
        food.angle = player.angle + Math.PI;
        this.foods.push(food); spawned++;
      }
      if (spawned) return true;
    }
    return false;
  }

  private playerDepthLimit(player: Player): number { return Math.max(SURFACE_DEPTH, Math.min(player.kaiju ? KAIJU_RULES.maximumDepth : OCEAN_MAX_DEPTH, playerSeafloorLimit(player.x, player.y, player.size, player.pitch))); }

  private clampPlayerDepth(player: Player, requested: number, hooked = false): number {
    const limit = this.playerDepthLimit(player);
    player.depthLimited = requested > limit + 0.001;
    return clamp(requested, hooked ? 0 : SURFACE_DEPTH, limit);
  }

  private localForage(player: Player, count = 3): void {
    if (!player.alive || player.airborne || player.seagullStruggle || player.fishing || player.netCapture) return;
    const depth = depthOf(player);
    const options = SPECIES.filter(species => {
      const band = this.speciesBand(species);
      return !species.predator && species.edible && !species.toxic && !species.benthic && species.sizeRange[0] < player.size && depth + 120 >= band[0] && depth - 120 <= band[1];
    });
    if (!options.length) return;
    const nearby = this.foods.filter(food => distance(food, player) < 240 && (food.kind === 'meat' || (food.size < player.size && getSpecies(food.species)?.edible !== false)) && !getSpecies(food.species)?.toxic);
    for (let i = nearby.length; i < count; i++) {
      const preferred = options.find(species => species.id === 'prawn') ?? options[i % options.length];
      const food = this.makeFood(preferred), angle = i * 2.4 + this.random() * 0.4;
      food.x = clamp(player.x + Math.cos(angle) * (65 + i * 22), 70, WORLD.width - 70);
      food.y = clamp(player.y + Math.sin(angle) * (65 + i * 22), 100, WORLD.height - 100);
      const maximum = Math.min(preferred.maxDepth, seafloorDepth(food.x, food.y) - 8, this.playerDepthLimit(player));
      if (maximum < preferred.minDepth) continue;
      food.depth = clamp(depth + Math.sin(i * 1.2) * 8, preferred.minDepth, maximum);
      food.size = Math.min(preferred.sizeRange[0] + this.random() * 2, player.size - 1);
      food.hp = food.maxHp = Math.max(6, Math.ceil(food.size * 0.6));
      if (!this.reserveCreatureSlot()) break;
      this.foods.push(food);
    }
  }

  /** A small school crosses the opening view, beyond the four easy first meals. */
  private nurserySchool(player: Player): void {
    const count = 6;
    if (this.players.size !== 1 || this.time !== 0 || this.populationCount + count > COMBAT_RULES.creatureBudget) return;
    const species = getSpecies('anchovy')!;
    if (this.foods.some(food => food.species === species.id && distance(food, player) < 550)) return;
    for (let i = 0; i < count; i++) {
      const x = player.x + 350 + (i % 2) * 58;
      const y = player.y - 190 + i * 41;
      const depth = depthOf(player) - 54 + Math.sin(i * 2.1) * 17;
      // Juvenile sizes and a shared bearing keep the original weather/gear RNG sequence.
      const member = this.makeFood(species, { x, y, depth }, { size: species.sizeRange[0] + i + 1, angle: Math.PI * 0.46 });
      this.foods.push(member);
    }
  }

  private safeSpawn(): Vec {
    const bounds = NURSERY_BOUNDS;
    let best = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2, depth: bounds.depth }, bestDistance = -Infinity;
    const largeOrDangerous = this.foods.filter(food => food.size >= STAGES[0].size || getSpecies(food.species)?.edible === false || getSpecies(food.species)?.toxic);
    for (let i = 0; i < 88; i++) {
      const grid = i - 48;
      const fractionX = i < 48 ? this.random() : (grid % 5 + 0.5) / 5;
      const fractionY = i < 48 ? this.random() : (Math.floor(grid / 5) + 0.5) / 8;
      const candidate = { x: bounds.minX + fractionX * (bounds.maxX - bounds.minX), y: bounds.minY + fractionY * (bounds.maxY - bounds.minY), depth: bounds.depth };
      const clearance = Math.min(
        ...this.predators.map(p => distance(p, candidate) - p.size - STAGES[0].size),
        ...this.hazards.filter(h => h.state !== 'retrieving').map(h => distance(h, candidate) - (h.kind === 'net' ? 140 : h.radius)),
        ...largeOrDangerous.map(food => distance(food, candidate) - food.size - STAGES[0].size),
        ...[...this.players.values()].filter(player => player.alive).map(player => distance(player, candidate) - player.size - STAGES[0].size),
      );
      if (clearance > bestDistance) { best = candidate; bestDistance = clearance; }
      if (clearance > 260) break;
    }
    return best;
  }

  addPlayer(id: string, name: string, color: string, speciesId = DEFAULT_FISH_ID): Player {
    const previous = this.players.get(id);
    this.bloodScents.delete(id);
    const fish = getPlayableFish(speciesId) ?? getPlayableFish(DEFAULT_FISH_ID)!;
    if (previous) { this.releaseFishing(previous); this.releaseNet(previous); previous.seagullStruggle = null; previous.airborne = null; }
    this.clearSeagullTargets(id);
    const player: Player = {
      id, name, color: PALETTE.includes(color as typeof PALETTE[number]) ? color : PALETTE[0], ...this.safeSpawn(),
      angle: 0, pitch: 0, species: fish.id, runCoins: 0, adaptation: null, size: STAGES[0].size * fish.sizeMultiplier, food: 0, stage: 0, hp: PLAYER_MAX_HP, stamina: 100,
      alive: true, boosting: false, boostExhausted: false, invulnerable: 5, joinedAt: this.time, survived: 0, deathReason: null, fishing: null, fishingResult: null,
      airborne: null, airborneResult: null, leapCooldown: 0,
      seagullStruggle: null, seagullEscape: null,
      netCapture: null, netResult: null,
      poison: null, depthLimited: false, visitedZones: [...(previous?.visitedZones ?? [])], dietSpecies: [...(previous?.dietSpecies ?? [])], recentMeals: [], lastAttack: null,
    };
    player.depth = this.clampPlayerDepth(player, depthOf(player));
    const runId = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    this.runs.set(id, { id: runId, sequence: 0 });
    player.challenges = createRunChallenges(runId);
    this.players.set(id, player);
    this.kaiju.sync(this.players, this.time);
    this.inputs.set(id, { x: 0, y: 0, dive: 0, boost: false, updated: this.time });
    this.localForage(player, 4);
    this.nurserySchool(player);
    return player;
  }

  removePlayer(id: string) {
    this.bloodScents.delete(id);
    const player = this.players.get(id);
    if (player) this.releaseFishing(player);
    if (player) this.releaseNet(player);
    if (player) { player.airborne = null; player.seagullStruggle = null; }
    this.clearSeagullTargets(id);
    this.runs.delete(id);
    this.players.delete(id); this.inputs.delete(id); this.fishingSessions.delete(id);
    this.kaiju.sync(this.players, this.time);
  }

  drainRewards(): ProgressReward[] { return this.rewards.splice(0); }

  private awardBonus(player: Player, coins: number): void {
    const run = this.runs.get(player.id);
    if (!run) return;
    player.runCoins = (player.runCoins ?? 0) + coins;
    this.rewards.push({ playerId: player.id, runId: run.id, sequence: ++run.sequence, coins, xp: 0 });
  }

  chooseAdaptation(id: string, requested: unknown, runId: unknown): boolean {
    const player = this.players.get(id), adaptation = getAdaptation(requested);
    if (!player?.alive || !adaptation || typeof runId !== 'string' || !player.challenges || player.challenges.runId !== runId) return false;
    // A retried selection is harmless, but it must still name this exact life.
    if (player.adaptation === adaptation.id) return true;
    if (!canChooseAdaptation(player)) return false;
    player.adaptation = adaptation.id;
    return true;
  }

  private playerBiteDamage(player: Player): number {
    return (COMBAT_RULES.baseDamage + player.stage * COMBAT_RULES.damagePerStage)
      * (getPlayableFish(player.species)?.attackMultiplier ?? 1)
      * (player.adaptation === 'sharp-bite' ? ADAPTATION_RULES.biteDamageMultiplier : 1);
  }

  setInput(id: string, input: InputState): void {
    if (!this.players.has(id) || !Number.isFinite(input.x) || !Number.isFinite(input.y) || (input.dive !== undefined && !Number.isFinite(input.dive)) || (input.bite !== undefined && typeof input.bite !== 'boolean') || (input.atomicBreath !== undefined && typeof input.atomicBreath !== 'boolean') || (input.biteTargetId !== undefined && !validBiteTargetId(input.biteTargetId))) return;
    let heading: Vec | undefined;
    if (input.heading !== undefined) {
      if (!input.heading || !Number.isFinite(input.heading.x) || !Number.isFinite(input.heading.y) || (input.heading.depth !== undefined && !Number.isFinite(input.heading.depth))) return;
      const scale = Math.max(Math.abs(input.heading.x), Math.abs(input.heading.y), Math.abs(input.heading.depth ?? 0));
      if (scale <= 1e-8) heading = { x: 0, y: 0, depth: 0 }; // Ignore zero heading while accepting valid movement.
      else {
        const x = input.heading.x / scale, y = input.heading.y / scale, z = (input.heading.depth ?? 0) / scale;
        const horizontal = Math.hypot(x, y);
        const angle = horizontal > 1e-8 ? Math.atan2(y, x) : this.players.get(id)!.angle;
        const pitch = clamp(-Math.atan2(z, horizontal), -Math.PI / 3, Math.PI / 3);
        heading = { x: Math.cos(angle) * Math.cos(pitch), y: Math.sin(angle) * Math.cos(pitch), depth: -Math.sin(pitch) };
      }
    }
    const dive = input.dive ?? 0;
    const length = Math.max(1, Math.hypot(input.x, input.y, dive));
    this.inputs.set(id, { x: input.x / length, y: input.y / length, dive: dive / length, boost: input.boost === true, bite: input.bite === true, atomicBreath: input.atomicBreath === true, ...(input.biteTargetId !== undefined ? { biteTargetId: input.biteTargetId } : {}), ...(heading ? { heading } : {}), updated: this.time });
  }

  private faceInput(player: Player, input: InputState): void {
    const facing = input.heading ?? { x: input.x, y: input.y, depth: input.dive ?? 0 };
    if (Math.hypot(facing.x, facing.y, facing.depth ?? 0) <= 0.01) return;
    if (Math.hypot(facing.x, facing.y) > 0.01) player.angle = Math.atan2(facing.y, facing.x);
    player.pitch = -Math.atan2(facing.depth ?? 0, Math.hypot(facing.x, facing.y));
  }

  private creatureHealth(creature: Food | Predator | Castaway): void {
    if (creature.kind === 'meat') return;
    const multiplier = getSpecies(creature.species)?.healthMultiplier ?? 1;
    const defaultMax = creature.kind === 'shark' || creature.kind === 'angler' ? Math.ceil(creature.size * 1.4 * multiplier) : Math.max(6, Math.ceil(creature.size * 0.6 * multiplier));
    creature.maxHp ??= defaultMax; creature.hp ??= creature.maxHp;
  }

  private threatKind(threat: Threat): NPCTargetKind { return 'alive' in threat ? 'player' : threat.kind === 'shark' || threat.kind === 'angler' ? 'predator' : 'food'; }

  private resolveThreat(id: string | null, kind: NPCTargetKind = 'player'): Threat | undefined {
    if (!id) return;
    if (kind === 'player') { const player = this.players.get(id); return player?.alive ? player : undefined; }
    const creature = (kind === 'food' ? this.foods : this.predators).find(entity => entity.id === id);
    return creature && creature.kind !== 'meat' && (creature.hp ?? 1) > 0 ? creature : undefined;
  }

  private reactToThreat(creature: Creature, threat: Threat): void {
    this.stopScentSearch(creature);
    this.proactiveHunts.delete(creature.id);
    if (this.injuryResponses.get(creature.id)?.alertOnly) {
      this.injuryResponses.delete(creature.id);
      creature.behavior = { state: 'idle', remaining: 0, targetId: null, targetKind: null };
    }
    this.foodHunts.delete(creature.id); creature.huntState = null;
    if ('value' in creature && isTentacleSquid(creature.species)) this.startSquidEscape(creature, threat);
    else if ('value' in creature && creature.kind === 'octopus' && (!creature.species || creature.species === 'reef-octopus')) this.startOctopusEscape(creature, threat);
    else if ('value' in creature && getSpecies(creature.species)?.locomotion === 'jet') this.startJetEscape(creature, threat);
    else this.startInjuryResponse(creature, threat);
  }

  private removeCreature(creature: Creature): boolean {
    const foods = this.foods.findIndex(entity => entity.id === creature.id), predators = this.predators.findIndex(entity => entity.id === creature.id);
    if (foods < 0 && predators < 0) return false;
    if (foods >= 0) this.foods.splice(foods, 1); else this.predators.splice(predators, 1);
    this.bloodScents.delete(creature.id); this.scentSearches.delete(creature.id); this.nextDiveSearch.delete(creature.id);
    const species = getSpecies(creature.species);
    if (species?.rarity) this.rareNextAt.set(species.id, this.time + ECOLOGY_RULES.rareCooldown);
    this.entityBirths.delete(creature.id); this.jetNextAt.delete(creature.id); this.injuryResponses.delete(creature.id); this.escapeRoutes.delete(creature.id); this.deepHunts.delete(creature.id); this.foodHunts.delete(creature.id); this.preyAlerts.delete(creature.id); this.nextForageScan.delete(creature.id); this.npcSatedUntil.delete(creature.id); this.proactiveHunts.delete(creature.id);
    return true;
  }

  private damageCreature(attacker: Creature, target: Creature, amount: number, consume: boolean): boolean {
    if (!this.resolveThreat(target.id, this.threatKind(target))) return false;
    this.creatureHealth(target);
    target.hp = Math.max(0, target.hp! - amount); target.lastHitAt = this.time;
    this.recordBloodScent(target);
    if (target.hp <= 0) {
      if (!this.removeCreature(target)) return false;
      if (!consume) this.dropMeat(target);
      return true;
    }
    this.reactToThreat(target, attacker);
    return false;
  }

  private dropMeat(creature: Food | Predator | Castaway): void {
    this.bloodScents.delete(creature.id); this.scentSearches.delete(creature.id); this.nextDiveSearch.delete(creature.id);
    const species = getSpecies(creature.species);
    if (species?.rarity) this.rareNextAt.set(species.id, this.time + ECOLOGY_RULES.rareCooldown);
    this.entityBirths.delete(creature.id); this.jetNextAt.delete(creature.id); this.injuryResponses.delete(creature.id); this.escapeRoutes.delete(creature.id); this.deepHunts.delete(creature.id); this.foodHunts.delete(creature.id); this.preyAlerts.delete(creature.id); this.nextForageScan.delete(creature.id); this.npcSatedUntil.delete(creature.id); this.proactiveHunts.delete(creature.id);
    const value = 'value' in creature ? Math.max(2, creature.value) : Math.max(8, Math.ceil(creature.size / 6));
    this.foods.push({
      id: `meat-${++this.sequence}`, kind: 'meat', x: creature.x, y: creature.y,
      depth: Math.max(SURFACE_DEPTH, Math.min(depthOf(creature) - 18, seafloorDepth(creature.x, creature.y) - 32)),
      size: 6, value, species: creature.species, sourceId: creature.id,
      sourceKind: creature.kind as NonNullable<Food['sourceKind']>, toxic: species?.toxic === true,
      expiresAt: this.time + COMBAT_RULES.meatSeconds, angle: creature.angle ?? 0,
    });
  }

  private eatMeat(player: Player, food: Food): boolean {
    const index = this.foods.indexOf(food);
    if (index < 0 || !canEatMeat(player, food, this.time)) return false;
    // Claim before issuing nutrition/rewards so every entry point and player shares one owner.
    this.foods.splice(index, 1);
    const kind = food.sourceKind === 'shark' || food.sourceKind === 'angler' ? 'fish' : food.sourceKind ?? 'meat';
    this.feed(player, food.value, getSpecies(food.species), kind, food.toxic === true, true);
    return true;
  }

  private bite(player: Player, input: InputState): void {
    if (!input.bite || !player.alive || player.fishing || player.airborne || player.seagullStruggle || player.netCapture) return;
    if (player.lastAttack && this.time - player.lastAttack.at < COMBAT_RULES.cooldown - 1e-8) return;
    let target: Food | Predator | Castaway | Hazard | undefined, nearest = Infinity;
    for (const creature of [...this.foods, ...this.predators, ...this.castaways.filter(castaway => castaway.phase === 'swimming')]) {
      if (input.biteTargetId !== undefined && creature.id !== input.biteTargetId) continue;
      if (creature.kind === 'meat') {
        if (!canBiteMeat(player, creature, this.time, this.inkClouds)) continue;
      } else {
        this.creatureHealth(creature);
        if (creature.hp! <= 0 || !canBiteTarget(player, creature)) continue;
      }
      const d = distance(creature, player);
      if (d - creature.size < nearest) { nearest = d - creature.size; target = creature; }
    }
    for (const hook of this.hazards) {
      if (input.biteTargetId !== undefined && hook.id !== input.biteTargetId) continue;
      if (!canBiteHookBait(player, hook, this.inkClouds)) continue;
      const d = distance(hook, player) - getHookBaitTarget(hook)!.size;
      if (d < nearest) { nearest = d; target = hook; }
    }
    if (!target) { player.lastAttack = { id: ++this.sequence, at: this.time, kind: 'miss' }; return; }
    if ('radius' in target) {
      if (this.latchHook(player, target)) player.lastAttack = { id: ++this.sequence, at: this.time, kind: 'eat', targetId: target.id, targetKind: 'bait' };
      else player.lastAttack = { id: ++this.sequence, at: this.time, kind: 'miss' };
      return;
    }
    if (target.kind === 'meat') {
      if (this.eatMeat(player, target)) player.lastAttack = { id: ++this.sequence, at: this.time, kind: 'eat', targetId: target.id, targetKind: 'meat', ...(target.species ? { species: target.species } : {}) };
      return;
    }
    const damage = Math.min(target.hp!, this.playerBiteDamage(player));
    target.hp = Math.max(0, target.hp! - damage); target.lastHitAt = this.time;
    if (target.kind !== 'castaway') this.recordBloodScent(target);
    const killed = target.hp <= 0;
    player.lastAttack = { id: ++this.sequence, at: this.time, kind: killed ? 'kill' : 'hit', targetId: target.id, ...(target.kind === 'castaway' ? { targetKind: 'castaway' as const } : {}), ...(target.species ? { species: target.species } : {}), damage, targetHp: target.hp, targetMaxHp: target.maxHp };
    if (killed) {
      const foodIndex = this.foods.findIndex(food => food.id === target!.id);
      if (foodIndex >= 0) this.foods.splice(foodIndex, 1);
      else {
        const predatorIndex = this.predators.findIndex(predator => predator.id === target!.id);
        if (predatorIndex >= 0) this.predators.splice(predatorIndex, 1);
        else { const castawayIndex = this.castaways.findIndex(castaway => castaway.id === target!.id); if (castawayIndex >= 0) this.castaways.splice(castawayIndex, 1); }
      }
      this.dropMeat(target);
    } else if (target.kind !== 'castaway') this.reactToThreat(target, player);
  }

  respawn(id: string, speciesId?: string): Player | null {
    const old = this.players.get(id);
    if (!old || old.alive) return null;
    return this.addPlayer(id, old.name, old.color, speciesId ?? old.species ?? DEFAULT_FISH_ID);
  }

  private retrieve(hazard: Hazard, from: Vec = hazard, lineBroken = false): void {
    hazard.retrieveFrom = { x: from.x, y: from.y, depth: depthOf(from) };
    hazard.lineBroken = lineBroken;
    hazard.state = 'retrieving'; hazard.age = 0; hazard.hookedPlayerId = null;
  }

  private releaseFishing(player: Player, result?: 'escaped' | 'caught'): void {
    const fishing = player.fishing;
    if (result === 'caught') {
      if (fishing) { player.x = fishing.anchor.x; player.y = fishing.anchor.y; }
      player.depth = 0; player.hp = 0; player.alive = false; player.deathReason = '被釣出水面';
    } else if (player.alive && fishing) player.depth = this.clampPlayerDepth(player, depthOf(player));
    if (fishing) {
      const hook = this.hazards.find(hazard => hazard.id === fishing.hookId);
      if (hook && hook.hookedPlayerId === player.id) this.retrieve(hook, player, result === 'escaped');
    }
    player.fishing = null; player.boosting = false;
    this.fishingSessions.delete(player.id);
    if (result) player.fishingResult = { kind: result, at: this.time };
    if (result !== 'caught' && player.alive) {
      if (fishing) player.invulnerable = Math.max(player.invulnerable, 3);
    }
  }

  private latchHook(player: Player, hook: Hazard): boolean {
    if (player.kaiju) return false;
    if (!canTakeHookBait(player, hook)) return false;
    hook.bait!.available = false;
    this.feed(player, hook.bait!.value, undefined, 'bait');
    const anchor = { x: hook.x, y: hook.y, depth: 0 };
    hook.hookedPlayerId = player.id;
    player.fishing = { hookId: hook.id, anchor, tension: 65, strain: 0, phase: 'reeling', phaseRemaining: FISHING_RULES.reelingSeconds, elapsed: 0 };
    player.fishingResult = null; player.boosting = false;
    this.fishingSessions.set(player.id, { initialDepth: Math.max(80, depthOf(player)), lineLength: distance(player, anchor) * 1.25 + 40, exhausted: false });
    return true;
  }

  private resetSeagull(gull: Seagull): void {
    if (gull.targetId) {
      const target = this.players.get(gull.targetId);
      if (target?.airborne) target.airborne.threatened = false;
    }
    gull.state = 'circling'; gull.targetId = null;
    gull.depth = clamp(depthOf(gull), -180, -80);
    this.seagullClocks.delete(gull.id);
  }

  private clearSeagullTargets(playerId: string): void {
    for (const gull of this.seagulls) if (gull.targetId === playerId) this.resetSeagull(gull);
  }

  private escapeSeagull(player: Player): void {
    const struggle = player.seagullStruggle;
    if (!struggle) return;
    const gull = this.seagulls.find(bird => bird.id === struggle.seagullId);
    const angle = gull?.angle ?? player.angle;
    this.clearSeagullTargets(player.id);
    player.seagullStruggle = null;
    player.seagullEscape = { at: this.time, seagullId: struggle.seagullId };
    player.airborneResult = null; player.boosting = false;
    player.depth = Math.min(-1, depthOf(player));
    player.airborne = { velocity: { x: Math.cos(angle) * 60, y: Math.sin(angle) * 60, depth: 35 }, elapsed: 0, threatened: false };
    player.angle = angle; player.pitch = -Math.atan2(35, 60);
    player.invulnerable = Math.max(player.invulnerable, 3.5);
    player.leapCooldown = Math.max(player.leapCooldown ?? 0, 4);
  }

  private updateSeagullStruggle(player: Player, input: InputState, dt: number): void {
    const struggle = player.seagullStruggle!;
    const gull = this.seagulls.find(bird => bird.id === struggle.seagullId);
    if (!gull || gull.state !== 'carrying' || gull.targetId !== player.id) { this.escapeSeagull(player); return; }
    const availableTime = Math.min(dt, struggle.remaining);
    struggle.elapsed += availableTime;
    struggle.remaining = Math.max(0, SEAGULL_STRUGGLE_RULES.seconds - struggle.elapsed);
    struggle.struggling = false; player.boosting = false;
    if (player.stamina <= 0.0001) { player.stamina = 0; struggle.exhausted = true; }
    if (!input.boost) {
      player.stamina = Math.min(100, player.stamina + SEAGULL_STRUGGLE_RULES.recoveryPerSecond * availableTime);
      if (player.stamina >= SEAGULL_STRUGGLE_RULES.recoverAt) struggle.exhausted = false;
    } else if (!struggle.exhausted && player.stamina > 0) {
      const effort = Math.min(availableTime, player.stamina / SEAGULL_STRUGGLE_RULES.staminaPerSecond);
      struggle.struggling = effort > 0;
      struggle.progress = Math.min(100, struggle.progress + SEAGULL_STRUGGLE_RULES.progressPerSecond * effort);
      player.stamina = Math.max(0, player.stamina - SEAGULL_STRUGGLE_RULES.staminaPerSecond * effort);
      if (player.stamina <= 0.0001) { player.stamina = 0; struggle.exhausted = true; }
    }
    if (struggle.progress >= 100) { this.escapeSeagull(player); return; }
    if (struggle.remaining <= 0.000001) {
      player.seagullStruggle = null; player.hp = 0; player.alive = false; player.boosting = false;
      player.deathReason = '躍出海面時被海鷗叼走';
      player.airborneResult = { kind: 'seagull', at: this.time, seagullId: gull.id };
      this.seagullClocks.set(gull.id, 0);
    }
  }

  private beginLeap(player: Player, input: InputState, speed: number): void {
    player.depth = 0;
    player.stamina = Math.max(0, player.stamina - LEAP_RULES.cost);
    player.leapCooldown = LEAP_RULES.cooldown;
    player.airborneResult = null; player.seagullEscape = null; player.boosting = false;
    player.airborne = { velocity: { x: input.x * speed, y: input.y * speed, depth: -(canHuntBirds(player) ? SURFACE_HUNT_RULES.birdLeapImpulse : 190 + 15 * Math.abs(input.dive ?? 0)) }, elapsed: 0, threatened: false };
    player.pitch = -Math.atan2(player.airborne.velocity.depth!, Math.hypot(player.airborne.velocity.x, player.airborne.velocity.y));
    let nearest: Seagull | undefined, nearestDistance = LEAP_RULES.gullRange as number;
    for (const gull of this.seagulls) {
      if (canHuntBirds(player) || player.size > LEAP_RULES.gullMaxPreySize || gull.state !== 'circling' || gull.targetId) continue;
      const d = distance(gull, player);
      if (d < nearestDistance) { nearest = gull; nearestDistance = d; }
    }
    // Exactly one encounter roll per jump; no per-frame rerolls and no invisible attacker.
    if (!canHuntBirds(player) && player.size <= LEAP_RULES.gullMaxPreySize && nearest && this.random() < LEAP_RULES.gullChance) {
      nearest.state = 'diving'; nearest.targetId = player.id;
      this.seagullClocks.set(nearest.id, 0); player.airborne.threatened = true;
    }
  }

  private updateAirborne(player: Player, dt: number): void {
    const flight = player.airborne!;
    const velocity = flight.velocity;
    const vertical = velocity.depth ?? 0;
    flight.elapsed += dt;
    player.x = clamp(player.x + velocity.x * dt, player.size + 10, WORLD.width - player.size - 10);
    player.y = clamp(player.y + velocity.y * dt, player.size + 35, WORLD.height - player.size - 25);
    player.depth = depthOf(player) + vertical * dt + 0.5 * LEAP_RULES.gravity * dt * dt;
    velocity.depth = vertical + LEAP_RULES.gravity * dt;
    player.pitch = -Math.atan2(velocity.depth, Math.hypot(velocity.x, velocity.y));
    if (Math.hypot(velocity.x, velocity.y) > 0.01) player.angle = Math.atan2(velocity.y, velocity.x);
    player.boosting = false; player.stamina = Math.min(100, player.stamina + 8 * dt);
    if (depthOf(player) >= 0 && velocity.depth > 0) {
      player.depth = SURFACE_DEPTH; player.airborne = null;
      player.airborneResult = { kind: 'landed', at: this.time };
      this.clearSeagullTargets(player.id);
      if (player.seagullEscape) {
        player.invulnerable = Math.max(player.invulnerable, 3);
        player.leapCooldown = Math.max(player.leapCooldown ?? 0, 3);
      }
    }
  }

  private updateSeagulls(dt: number): void {
    for (let i = 0; i < this.seagulls.length; i++) {
      const gull = this.seagulls[i];
      if (gull.state === 'circling') {
        const home = this.gullHomes.get(gull.id), approaching = home && Math.hypot(home.x - gull.x, home.y - gull.y) > 280;
        if (approaching) {
          const desired = Math.atan2(home.y - gull.y, home.x - gull.x), turn = Math.atan2(Math.sin(desired - gull.angle), Math.cos(desired - gull.angle));
          gull.angle += clamp(turn, -dt * 1.5, dt * 1.5);
        } else gull.angle += dt * (0.18 + i * 0.025);
        const speed = approaching ? 75 : 48;
        gull.x += Math.cos(gull.angle) * speed * dt; gull.y += Math.sin(gull.angle) * speed * dt;
        gull.depth = -125 + Math.sin(this.time * 0.7 + i * 1.8) * 40;
        if (gull.x < 70 || gull.x > WORLD.width - 70) { gull.x = clamp(gull.x, 70, WORLD.width - 70); gull.angle = Math.PI - gull.angle; }
        if (gull.y < 70 || gull.y > WORLD.height - 70) { gull.y = clamp(gull.y, 70, WORLD.height - 70); gull.angle = -gull.angle; }
        continue;
      }
      const elapsed = (this.seagullClocks.get(gull.id) ?? 0) + dt;
      this.seagullClocks.set(gull.id, elapsed);
      const target = gull.targetId ? this.players.get(gull.targetId) : undefined;
      if (gull.state === 'carrying') {
        const survivingTarget = target?.alive && target.seagullStruggle?.seagullId === gull.id;
        const failedTarget = target && !target.alive && target.airborneResult?.kind === 'seagull' && target.airborneResult.seagullId === gull.id;
        if (!target || (!survivingTarget && !failedTarget) || (failedTarget && elapsed >= SEAGULL_CARRY_ANIMATION_SECONDS)) { this.resetSeagull(gull); continue; }
        gull.x = clamp(gull.x + Math.cos(gull.angle) * 95 * dt, 50, WORLD.width - 50);
        gull.y = clamp(gull.y + Math.sin(gull.angle) * 95 * dt, 50, WORLD.height - 50);
        gull.depth = Math.max(-250, depthOf(gull) - 105 * dt);
        target.x = gull.x; target.y = gull.y; target.depth = depthOf(gull) + 18;
        continue;
      }
      if (!target?.alive || !target.airborne || target.fishing || canHuntBirds(target) || target.size > LEAP_RULES.gullMaxPreySize || elapsed > 2.5) { this.resetSeagull(gull); continue; }
      if (elapsed < LEAP_RULES.gullWarning) continue;
      const dx = target.x - gull.x, dy = target.y - gull.y, dz = depthOf(target) - depthOf(gull);
      const d = Math.hypot(dx, dy, dz), move = Math.min(d, LEAP_RULES.gullSpeed * dt);
      if (d > 0) { gull.x += dx / d * move; gull.y += dy / d * move; gull.depth = depthOf(gull) + dz / d * move; }
      if (Math.hypot(dx, dy) > 0.01) gull.angle = Math.atan2(dy, dx);
      if (!canHuntBirds(target) && target.size <= LEAP_RULES.gullMaxPreySize && depthOf(target) < 0 && distance(gull, target) <= 12 + target.size * 0.65) {
        target.boosting = false; target.airborne = null; target.airborneResult = null; target.seagullEscape = null;
        target.seagullStruggle = { seagullId: gull.id, elapsed: 0, remaining: SEAGULL_STRUGGLE_RULES.seconds, progress: 0, struggling: false, exhausted: target.stamina <= 0 };
        gull.state = 'carrying'; this.seagullClocks.set(gull.id, 0);
        gull.x = target.x; gull.y = target.y; gull.depth = depthOf(target) - 18;
      }
    }
    this.replenishSeagulls();
  }

  private biteSeagull(player: Player, input: InputState): void {
    if (!input.bite || !canHuntBirds(player) || !player.alive || !player.airborne || depthOf(player) >= 0 || player.fishing || player.netCapture || player.seagullStruggle) return;
    if (player.lastAttack && this.time - player.lastAttack.at < COMBAT_RULES.cooldown - 1e-8) return;
    let target: Seagull | undefined, nearest = Infinity;
    for (const gull of this.seagulls) {
      if (gull.state === 'carrying' || (input.biteTargetId !== undefined && input.biteTargetId !== gull.id)) continue;
      gull.size ??= SURFACE_HUNT_RULES.birdSize; gull.maxHp ??= SURFACE_HUNT_RULES.birdHp; gull.hp ??= gull.maxHp;
      if (gull.hp <= 0 || !canBiteTarget(player, { ...gull, size: gull.size })) continue;
      const d = distance(gull, player) - gull.size;
      if (d < nearest) { nearest = d; target = gull; }
    }
    if (!target) { player.lastAttack = { id: ++this.sequence, at: this.time, kind: 'miss' }; return; }
    const damage = Math.min(target.hp!, this.playerBiteDamage(player));
    target.hp! -= damage; target.lastHitAt = this.time;
    const killed = target.hp! <= 0;
    player.lastAttack = { id: ++this.sequence, at: this.time, kind: killed ? 'kill' : 'hit', targetId: target.id, targetKind: 'seagull', damage, targetHp: target.hp, targetMaxHp: target.maxHp };
    if (killed) {
      this.resetSeagull(target); this.seagulls.splice(this.seagulls.indexOf(target), 1); this.gullHomes.delete(target.id);
      this.nextGullAt = Math.max(this.nextGullAt, this.time + SURFACE_HUNT_RULES.birdRespawnSeconds);
      this.feed(player, SURFACE_HUNT_RULES.birdValue, undefined, 'seagull', false, true);
    }
  }

  private replenishSeagulls(): void {
    if (this.time < this.nextGullAt) return;
    this.nextGullAt = this.time + SURFACE_HUNT_RULES.birdRespawnSeconds;
    const players = [...this.players.values()].filter(player => player.alive);
    if (!players.length) return;
    const near = players[Math.floor(this.random() * players.length)];
    if (this.seagulls.filter(gull => Math.hypot(gull.x - near.x, gull.y - near.y) < 1800).length >= 3) return;
    if (this.seagulls.length >= SURFACE_HUNT_RULES.maximumBirds) {
      const far = this.seagulls.findIndex(gull => gull.state === 'circling' && !gull.targetId && this.time - (gull.lastHitAt ?? -Infinity) >= 10 && players.every(player => distance(player, gull) > 2500));
      if (far < 0) return;
      this.gullHomes.delete(this.seagulls[far].id); this.seagulls.splice(far, 1);
    }
    for (let i = 0; i < 20; i++) {
      const angle = this.random() * Math.PI * 2, radius = 1000 + this.random() * 400;
      const x = clamp(near.x + Math.cos(angle) * radius, 100, WORLD.width - 100), y = clamp(near.y + Math.sin(angle) * radius, 100, WORLD.height - 100);
      if (players.some(player => Math.hypot(player.x - x, player.y - y) < 900)) continue;
      const home = this.boats.find(boat => boat.state === 'floating' && Math.hypot(near.x - boat.x, near.y - boat.y) < 1200) ?? near;
      const heading = Math.atan2(home.y - y, home.x - x), id = `gull-${++this.sequence}`;
      this.seagulls.push({ id, x, y, depth: -90, angle: heading, state: 'circling', targetId: null, hp: SURFACE_HUNT_RULES.birdHp, maxHp: SURFACE_HUNT_RULES.birdHp, size: SURFACE_HUNT_RULES.birdSize });
      this.gullHomes.set(id, { x: home.x, y: home.y, depth: 0 });
      return;
    }
  }

  private updateFishing(player: Player, input: InputState, dt: number): void {
    const fishing = player.fishing!;
    const hook = this.hazards.find(hazard => hazard.id === fishing.hookId);
    const session = this.fishingSessions.get(player.id);
    if (!hook || !session || hook.hookedPlayerId !== player.id || (hook.state !== undefined && hook.state !== 'active')) {
      this.releaseFishing(player); return;
    }
    fishing.elapsed += dt; fishing.phaseRemaining -= dt;
    if (fishing.phaseRemaining <= 0) {
      fishing.phase = fishing.phase === 'reeling' ? 'slack' : 'reeling';
      fishing.phaseRemaining += fishing.phase === 'reeling' ? FISHING_RULES.reelingSeconds : FISHING_RULES.slackSeconds;
    }
    const slack = fishing.phase === 'slack';
    const dive = input.dive ?? 0;
    const awayX = player.x - fishing.anchor.x, awayY = player.y - fishing.anchor.y, awayZ = depthOf(player);
    const length = Math.hypot(awayX, awayY, awayZ) || 1;
    const resistance = clamp((input.x * awayX + input.y * awayY + dive * awayZ) / length, 0, 1);
    const moving = Math.hypot(input.x, input.y, dive) > 0.01;
    this.faceInput(player, input);
    if (session.exhausted && player.stamina >= 24) session.exhausted = false;
    player.boosting = input.boost && moving && player.stamina > 4 && !session.exhausted;
    player.stamina = clamp(player.stamina + (player.boosting
      ? -(slack ? FISHING_RULES.slackStaminaPerSecond : FISHING_RULES.reelingStaminaPerSecond)
      : input.boost ? 9 : FISHING_RULES.recoveryPerSecond) * dt, 0, 100);
    if (player.stamina <= 4) session.exhausted = true;
    const strainRate = resistance * (slack ? (player.boosting ? FISHING_RULES.slackBoostStrainPerSecond : 5) : player.boosting ? 1 : 0) - (slack ? 0 : 1.2);
    fishing.strain = clamp(fishing.strain + strainRate * dt, 0, FISHING_RULES.strainToSnap);
    const desiredTension = slack ? 20 + resistance * (player.boosting ? 65 : 15) : 65 + resistance * (player.boosting ? 35 : 20);
    fishing.tension += (desiredTension - fishing.tension) * Math.min(1, dt * 8);
    // The angler's baseline reel rate catches an idle fish in about ten seconds,
    // regardless of the hook's starting depth. Players can resist but cannot tow forever.
    const latePull = 1 + Math.max(0, fishing.elapsed - 12) * 0.6;
    const pull = session.initialDepth / 10 * (slack ? 0.45 : 1.4) * (1 - resistance * 0.32) * latePull;
    const towFraction = clamp(pull * dt / Math.max(12, depthOf(player)), 0, 1);
    const swimSpeed = player.boosting ? 40 : 22;
    player.x += (fishing.anchor.x - player.x) * towFraction + input.x * swimSpeed * dt;
    player.y += (fishing.anchor.y - player.y) * towFraction + input.y * swimSpeed * dt;
    player.depth = this.clampPlayerDepth(player, depthOf(player) - pull * dt + dive * (slack ? (player.boosting ? 32 : 10) : 4) * dt, true);
    const tetherDistance = distance(player, fishing.anchor);
    if (tetherDistance > session.lineLength) {
      const ratio = session.lineLength / tetherDistance;
      player.x = fishing.anchor.x + (player.x - fishing.anchor.x) * ratio;
      player.y = fishing.anchor.y + (player.y - fishing.anchor.y) * ratio;
      player.depth *= ratio;
    }
    player.x = clamp(player.x, player.size + 10, WORLD.width - player.size - 10);
    player.y = clamp(player.y, player.size + 35, WORLD.height - player.size - 25);
    player.depth = this.clampPlayerDepth(player, depthOf(player), true);
    if (fishing.strain >= FISHING_RULES.strainToSnap) this.releaseFishing(player, 'escaped');
    else if (depthOf(player) <= 4 || fishing.elapsed >= FISHING_RULES.maximumSeconds) this.releaseFishing(player, 'caught');
  }

  private freeForNet(player: Player): boolean {
    return player.alive && !player.kaiju && !player.airborne && !player.fishing && !player.seagullStruggle && !player.netCapture;
  }

  private releaseNet(player: Player, result?: 'released'): void {
    const netId = player.netCapture?.netId;
    for (const hazard of this.hazards) if (hazard.net) hazard.net.capturedPlayerIds = hazard.net.capturedPlayerIds.filter(id => id !== player.id);
    for (const members of this.netEnclosures.values()) members.delete(player.id);
    for (const passengers of this.netHauls.values()) passengers.delete(player.id);
    player.netCapture = null;
    if (netId && result) {
      player.netResult = { netId, kind: result, at: this.time };
      if (player.alive) { player.depth = this.clampPlayerDepth(player, depthOf(player)); player.invulnerable = Math.max(player.invulnerable, 3); }
    }
  }

  private initializeNet(hazard: Hazard): void {
    if (hazard.net) return;
    const targetDepth = clamp(depthOf(hazard), NET_RULES.minimumDepth, Math.min(NET_RULES.maximumDepth, seafloorDepth(hazard.x, hazard.y) - 20));
    hazard.net = { phase: 'sinking', age: 0, targetDepth, topDepth: 0, bottomDepth: 0, mouthRadius: hazard.radius, capturedPlayerIds: [] };
    hazard.depth = 0;
    hazard.state ??= 'active';
    hazard.age ??= 0;
  }

  /** Boats give new arrivals time to get their bearings, including on respawn. */
  private netGrace(player: Player, hazard: Hazard): boolean {
    return !!hazard.boatId && !!hazard.origin && player.survived < NET_RULES.spawnGrace;
  }

  private enclosedBy(hazard: Hazard): Set<string> {
    const members = new Set<string>();
    for (const player of this.players.values()) {
      if (this.freeForNet(player) && player.invulnerable <= 0 && !this.netGrace(player, hazard)
        && isInsideNet(hazard, player, player.size)) members.add(player.id);
    }
    return members;
  }

  /** The open bottom is the only exit after the falling skirt starts to close. */
  private constrainClosingNets(player: Player, previous: Vec): void {
    for (const hazard of this.hazards) {
      const net = hazard.net;
      if (hazard.kind !== 'net' || hazard.state !== 'active' || net?.phase !== 'closing') continue;
      const members = this.netEnclosures.get(hazard.id);
      if (!members) continue;
      if (!this.freeForNet(player) || this.netGrace(player, hazard)) { members.delete(player.id); continue; }
      const margin = player.size * NET_RULES.bodyMargin;
      const radial = Math.hypot(player.x - hazard.x, player.y - hazard.y);
      if (!members.has(player.id)) {
        const enteredBottom = depthOf(previous) > net.bottomDepth && depthOf(player) <= net.bottomDepth && radial + margin <= net.mouthRadius;
        if (enteredBottom && player.invulnerable <= 0) members.add(player.id);
        else {
          if (isInsideNet(hazard, player, player.size) && !isInsideNet(hazard, previous, player.size)) {
            player.x = previous.x; player.y = previous.y; player.depth = depthOf(previous);
          }
          continue;
        }
      }
      if (depthOf(player) > net.bottomDepth && radial + margin <= net.mouthRadius) { members.delete(player.id); continue; }
      player.depth = clamp(depthOf(player), net.topDepth + margin, net.bottomDepth - margin);
      const allowed = Math.max(0, getNetRadiusAtDepth(net, hazard.radius, player.depth) - margin);
      if (radial > allowed) {
        player.x = hazard.x + (player.x - hazard.x) / radial * allowed;
        player.y = hazard.y + (player.y - hazard.y) / radial * allowed;
      }
      player.depth = this.clampPlayerDepth(player, depthOf(player));
    }
  }

  private updateNet(hazard: Hazard, dt: number): boolean {
    this.initializeNet(hazard);
    const net = hazard.net!;
    if (hazard.state === 'casting') {
      if ((hazard.age ?? 0) >= (hazard.castDuration ?? NET_RULES.castSeconds)) { hazard.state = 'active'; hazard.age = 0; }
      return false;
    }
    if (hazard.state === 'retrieving') return (hazard.age ?? 0) >= HAZARD_RETRIEVE_SECONDS;
    net.age += dt;
    if (net.phase === 'sinking') {
      net.bottomDepth = Math.min(net.targetDepth, net.bottomDepth + NET_RULES.sinkSpeed * dt);
      net.topDepth = net.bottomDepth - Math.min(NET_RULES.height, net.bottomDepth);
      if (net.bottomDepth >= net.targetDepth - 1e-8) {
        net.phase = 'closing'; net.age = 0;
        this.netEnclosures.set(hazard.id, this.enclosedBy(hazard));
      }
    } else if (net.phase === 'closing') {
      // Explicit fixtures may start during closing; ownership still derives from actual positions.
      if (!this.netEnclosures.has(hazard.id)) this.netEnclosures.set(hazard.id, this.enclosedBy(hazard));
      net.mouthRadius = hazard.radius * Math.max(0, 1 - net.age / NET_RULES.closingSeconds);
      if (net.age >= NET_RULES.closingSeconds - 1e-8) {
        for (const id of this.netEnclosures.get(hazard.id) ?? []) {
          const player = this.players.get(id);
          if (player) this.constrainClosingNets(player, player);
        }
        const passengers = new Map<string, Vec>();
        for (const id of this.netEnclosures.get(hazard.id) ?? []) {
          const player = this.players.get(id);
          if (!player || !this.freeForNet(player) || !isInsideNet(hazard, player, player.size)) continue;
          player.netCapture = { netId: hazard.id, elapsed: 0 }; player.netResult = null; player.boosting = false;
          passengers.set(id, { x: player.x - hazard.x, y: player.y - hazard.y, depth: depthOf(player) - (net.topDepth + net.bottomDepth) / 2 });
        }
        net.capturedPlayerIds = [...passengers.keys()];
        this.netHauls.set(hazard.id, passengers); this.netEnclosures.delete(hazard.id);
        net.phase = 'hauling'; net.age = 0; net.mouthRadius = 0;
      }
    } else {
      net.topDepth -= NET_RULES.haulSpeed * dt; net.bottomDepth -= NET_RULES.haulSpeed * dt;
      const center = (net.topDepth + net.bottomDepth) / 2, scale = getNetScale(net);
      const passengers = this.netHauls.get(hazard.id);
      for (const id of [...net.capturedPlayerIds]) {
        const player = this.players.get(id), offset = passengers?.get(id);
        const alivePassenger = player?.alive && player.netCapture?.netId === hazard.id;
        const caughtPassenger = player && !player.alive && player.netResult?.kind === 'caught' && player.netResult.netId === hazard.id;
        if (!player || !offset || (!alivePassenger && !caughtPassenger)) { net.capturedPlayerIds = net.capturedPlayerIds.filter(value => value !== id); passengers?.delete(id); continue; }
        player.depth = center + depthOf(offset);
        const radius = Math.max(0, getNetRadiusAtDepth(net, hazard.radius, player.depth) - player.size * NET_RULES.bodyMargin);
        const d = Math.hypot(offset.x, offset.y), factor = d > 0 ? Math.min(scale, radius / d) : 0;
        player.x = hazard.x + offset.x * factor; player.y = hazard.y + offset.y * factor;
      }
      if (net.bottomDepth <= 0 && net.caughtAt === undefined) {
        net.caughtAt = this.time;
        for (const id of net.capturedPlayerIds) {
          const player = this.players.get(id);
          if (!player?.alive || player.netCapture?.netId !== hazard.id) continue;
          player.hp = 0; player.alive = false; player.poison = null; player.boosting = false; player.netCapture = null;
          player.deathReason = '被漁網收起帶出海面'; player.netResult = { kind: 'caught', netId: hazard.id, at: this.time };
        }
      }
      if (net.caughtAt !== undefined && this.time - net.caughtAt >= NET_CAUGHT_ANIMATION_SECONDS - 1e-8) return true;
    }
    hazard.depth = (net.topDepth + net.bottomDepth) / 2;
    return false;
  }

  private updateNetCapture(player: Player, input: InputState, dt: number): void {
    const capture = player.netCapture!;
    const hazard = this.hazards.find(entry => entry.id === capture.netId);
    if (!hazard?.net || hazard.net.phase !== 'hauling' || !hazard.net.capturedPlayerIds.includes(player.id)) { this.releaseNet(player, 'released'); return; }
    capture.elapsed += dt;
    this.faceInput(player, input); player.pitch = 0; player.boosting = false;
    player.stamina = Math.min(100, player.stamina + 17 * dt);
  }

  private castingBoat(kind: Hazard['kind'], origin: Vec, target: Vec): Boat | null {
    const reusable = this.boats.find(boat => boat.state === 'floating' && boat.kind === kind && Math.hypot(boat.x - target.x, boat.y - target.y) >= 150 && Math.hypot(boat.x - target.x, boat.y - target.y) <= 650);
    if (reusable) return reusable;
    if (this.boats.length >= SURFACE_HUNT_RULES.maximumBoats || this.castaways.length + this.boats.filter(boat => !boat.crewReleased).length >= SURFACE_HUNT_RULES.maximumCastaways || !this.reserveCreatureSlot()) return null;
    const angle = Math.atan2(target.y - origin.y, target.x - origin.x);
    const marginX = Math.abs(Math.cos(angle)) * SURFACE_HUNT_RULES.hullHalfLength + Math.abs(Math.sin(angle)) * SURFACE_HUNT_RULES.hullHalfWidth + 15;
    const marginY = Math.abs(Math.sin(angle)) * SURFACE_HUNT_RULES.hullHalfLength + Math.abs(Math.cos(angle)) * SURFACE_HUNT_RULES.hullHalfWidth + 15;
    const boat: Boat = { id: `boat-${++this.sequence}`, x: clamp(origin.x, marginX, WORLD.width - marginX), y: clamp(origin.y, marginY, WORLD.height - marginY), depth: 0, angle, kind, state: 'floating', age: 0, crewReleased: false, rollDirection: this.random() < 0.5 ? -1 : 1 };
    this.boats.push(boat); // Its unlaunched crew already occupies one population slot.
    return boat;
  }

  private releaseBoatGear(boat: Boat): void {
    const ids = new Set(this.hazards.filter(hazard => hazard.boatId === boat.id).map(hazard => hazard.id));
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      if (player.fishing && ids.has(player.fishing.hookId)) this.releaseFishing(player);
      if (player.netCapture && ids.has(player.netCapture.netId)) this.releaseNet(player, 'released');
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) if (ids.has(this.hazards[i].id)) this.hazards.splice(i, 1);
    for (const id of ids) { this.netEnclosures.delete(id); this.netHauls.delete(id); }
  }

  private ramBoat(player: Player, previous: Vec, next: Vec, dt: number): boolean {
    if (!canCapsizeBoats(player) || !player.boosting || !this.freeForNet(player) || (depthOf(previous) - depthOf(next)) / Math.max(dt, 1e-8) < SURFACE_HUNT_RULES.minimumRamUpSpeed || [...this.netEnclosures.values()].some(members => members.has(player.id))) return false;
    for (const boat of this.boats) {
      if (boat.state !== 'floating' || !intersectsBoatUnderside(boat, previous, next, player.size)) continue;
      boat.state = 'rocking'; boat.age = 0; boat.rammedBy = player.id;
      this.releaseBoatGear(boat);
      player.depth = SURFACE_HUNT_RULES.hullBottomDepth + player.size * 0.55;
      player.boosting = false; player.leapCooldown = Math.max(player.leapCooldown ?? 0, 1.2);
      return true;
    }
    return false;
  }

  private updateCastaways(dt: number): void {
    for (let index = this.castaways.length - 1; index >= 0; index--) {
      const castaway = this.castaways[index];
      if (castaway.expiresAt <= this.time) { this.castaways.splice(index, 1); continue; }
      castaway.age += dt;
      if (castaway.phase === 'falling') {
        castaway.x = clamp(castaway.x + castaway.velocity.x * dt, castaway.size, WORLD.width - castaway.size);
        castaway.y = clamp(castaway.y + castaway.velocity.y * dt, castaway.size, WORLD.height - castaway.size);
        const vertical = castaway.velocity.depth ?? 0;
        castaway.depth = depthOf(castaway) + vertical * dt + 0.5 * SURFACE_HUNT_RULES.castawayGravity * dt * dt;
        castaway.velocity.depth = vertical + SURFACE_HUNT_RULES.castawayGravity * dt;
        if (depthOf(castaway) >= SURFACE_HUNT_RULES.castawayFloatDepth && castaway.velocity.depth > 0) {
          castaway.phase = 'swimming'; castaway.age = 0; castaway.depth = SURFACE_HUNT_RULES.castawayFloatDepth;
          castaway.velocity = { x: 0, y: 0, depth: 0 };
        }
      } else {
        const threat = [...this.players.values()].filter(player => player.alive && !player.airborne && distance(player, castaway) < 300).sort((a, b) => distance(a, castaway) - distance(b, castaway))[0];
        if (threat) castaway.angle = Math.atan2(castaway.y - threat.y, castaway.x - threat.x);
        castaway.velocity = { x: Math.cos(castaway.angle) * SURFACE_HUNT_RULES.castawaySwimSpeed, y: Math.sin(castaway.angle) * SURFACE_HUNT_RULES.castawaySwimSpeed, depth: 0 };
        castaway.x = clamp(castaway.x + castaway.velocity.x * dt, castaway.size, WORLD.width - castaway.size);
        castaway.y = clamp(castaway.y + castaway.velocity.y * dt, castaway.size, WORLD.height - castaway.size);
        castaway.depth = SURFACE_HUNT_RULES.castawayFloatDepth + Math.sin(castaway.age * 2) * 1.5;
      }
    }
  }

  private updateBoats(dt: number): void {
    for (let index = this.boats.length - 1; index >= 0; index--) {
      const boat = this.boats[index];
      boat.age += dt;
      if (boat.state === 'rocking' && boat.age >= SURFACE_HUNT_RULES.rockingSeconds - 1e-8) { boat.state = 'capsizing'; boat.age = 0; }
      if (boat.state === 'capsizing') {
        if (!boat.crewReleased && boat.age >= SURFACE_HUNT_RULES.crewLaunchAt - 1e-8) {
          boat.crewReleased = true;
          const velocity = getBoatCrewLaunchVelocity(boat);
          this.castaways.push({ id: `castaway-${++this.sequence}`, boatId: boat.id, kind: 'castaway', ...getBoatCrewPosition(boat), angle: Math.atan2(velocity.y, velocity.x), phase: 'falling', age: 0, velocity, size: SURFACE_HUNT_RULES.castawaySize, hp: SURFACE_HUNT_RULES.castawayHp, maxHp: SURFACE_HUNT_RULES.castawayHp, value: SURFACE_HUNT_RULES.castawayValue, expiresAt: this.time + SURFACE_HUNT_RULES.castawayLifetime });
        }
        if (boat.age >= SURFACE_HUNT_RULES.capsizingSeconds - 1e-8) { boat.state = 'capsized'; boat.age = 0; }
      }
      const distantUnused = boat.state === 'floating' && boat.age > 120 && !this.hazards.some(hazard => hazard.boatId === boat.id) && [...this.players.values()].every(player => distance(player, boat) > 2200);
      if ((boat.state === 'capsized' && boat.age >= SURFACE_HUNT_RULES.capsizedSeconds) || distantUnused) this.boats.splice(index, 1);
    }
  }

  /** Estimate the swim once at launch. Turning, diving or changing speed
   * during flight and sinking can leave the net completely empty. */
  private leadNet(player: Player): Required<Vec> | undefined {
    const depth = clamp(depthOf(player) + 42 + this.random() * 36, NET_RULES.minimumDepth, NET_RULES.maximumDepth);
    const input = this.inputs.get(player.id);
    const speed = (190 - player.stage * 8) * (getPlayableFish(player.species)?.speedMultiplier ?? 1);
    const travel = speed * (NET_RULES.castSeconds + depth / NET_RULES.sinkSpeed);
    const drift = input && this.time - input.updated <= .6 ? input : { x: 0, y: 0 };
    const angle = this.random() * Math.PI * 2, miss = 40 + this.random() * 145;
    const x = player.x + drift.x * travel + Math.cos(angle) * miss;
    const y = player.y + drift.y * travel + Math.sin(angle) * miss;
    const margin = NET_RULES.radius + 40;
    if (x < margin || y < margin || x > WORLD.width - margin || y > WORLD.height - margin) return;
    // The open skirt must leave room beneath it for a normal escape dive.
    if (playerSeafloorLimit(x, y, player.size, Math.PI / 3) < depth + 30) return;
    return { x, y, depth };
  }

  private castWave(): void {
    const alive = [...this.players.values()].filter(player => player.alive);
    if (!alive.length) return;
    const count = this.event.kind === 'fishing' ? 2 : 1;
    for (let i = 0; i < count && this.hazards.length < FISHING_RULES.maximumHazards; i++) {
      const near = alive[Math.floor(this.random() * alive.length)];
      let x = near.x, y = near.y;
      for (let attempt = 0; attempt < 12; attempt++) {
        const angle = this.random() * Math.PI * 2, radius = 250 + this.random() * 400;
        x = clamp(near.x + Math.cos(angle) * radius, 120, WORLD.width - 120);
        y = clamp(near.y + Math.sin(angle) * radius, 120, WORLD.height - 120);
        if (Math.hypot(x - near.x, y - near.y) >= 250) break;
      }
      const shallow = this.freeForNet(near) && near.survived >= NET_RULES.spawnGrace
        && near.invulnerable <= 0 && depthOf(near) <= NET_RULES.maximumDepth - 25;
      const roll = this.random();
      const kind = roll < (shallow ? NET_RULES.shallowNetChance : .3) ? 'net' : 'hook';
      // A two-boat wave gets at most one predictive cast, never a double trap.
      const lead = i === 0 && shallow && roll < NET_RULES.leadChance ? this.leadNet(near) : undefined;
      if (lead) { x = lead.x; y = lead.y; }
      const launchAngle = this.random() * Math.PI * 2, launchDistance = 150 + this.random() * 250;
      const boat = this.castingBoat(kind, { x: x + Math.cos(launchAngle) * launchDistance, y: y + Math.sin(launchAngle) * launchDistance }, { x, y });
      if (!boat) continue;
      const hazard: Hazard = {
        id: `cast-${++this.sequence}`, kind, x, y, depth: kind === 'hook' ? 130 + this.random() * 300 : lead?.depth ?? NET_RULES.minimumDepth + this.random() * (NET_RULES.maximumDepth - NET_RULES.minimumDepth),
        radius: kind === 'hook' ? 22 : NET_RULES.radius, phase: this.random() * Math.PI * 2,
        state: 'casting', age: 0, castDuration: kind === 'net' ? NET_RULES.castSeconds : 3.2 + this.random() * 1.4,
        activeDuration: kind === 'hook' ? 20 + this.random() * 15 : 12 + this.random() * 8,
        origin: { x: boat.x, y: boat.y, depth: -80 }, boatId: boat.id, hookedPlayerId: null, lineBroken: false,
        ...(kind === 'hook' ? { bait: { size: 6, value: 2, available: true } } : {}),
      };
      if (kind === 'net') this.initializeNet(hazard);
      this.hazards.push(hazard);
    }
  }

  private updateHazards(dt: number): void {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const hazard = this.hazards[i];
      if (hazard.kind === 'net') {
        hazard.age = (hazard.age ?? 0) + dt;
        if (this.updateNet(hazard, dt)) {
          for (const player of this.players.values()) if (player.netCapture?.netId === hazard.id) this.releaseNet(player, 'released');
          this.netEnclosures.delete(hazard.id); this.netHauls.delete(hazard.id); this.hazards.splice(i, 1);
        }
        continue;
      }
      if (hazard.state === undefined) continue; // Hand-authored fixtures without lifecycle metadata are active.
      hazard.age = (hazard.age ?? 0) + dt;
      if (hazard.state === 'casting' && hazard.age >= (hazard.castDuration ?? 3.2)) { hazard.state = 'active'; hazard.age = 0; }
      else if (hazard.state === 'active' && !hazard.hookedPlayerId && hazard.age >= (hazard.activeDuration ?? 25)) this.retrieve(hazard);
      else if (hazard.state === 'retrieving' && hazard.age >= HAZARD_RETRIEVE_SECONDS) this.hazards.splice(i, 1);
    }
    const liveHazards = new Set(this.hazards.map(hazard => hazard.id));
    for (const id of this.netEnclosures.keys()) if (!liveHazards.has(id)) this.netEnclosures.delete(id);
    for (const id of this.netHauls.keys()) if (!liveHazards.has(id)) this.netHauls.delete(id);
    if (this.time >= this.nextCastAt) {
      if (this.weather.kind === 'storm') { this.nextCastAt = this.time + 2; return; }
      this.castWave();
      this.nextCastAt = this.time + (this.event.kind === 'fishing' ? 5 + this.random() * 3 : 8 + this.random() * 6);
    }
  }

  private feed(player: Player, value: number, species?: Species, kind: MealEvent['kind'] = species?.kind ?? 'bait', toxicOverride = false, rewards = false): void {
    const healthBefore = player.hp;
    const previousStage = player.stage;
    player.food += value; player.stage = getStage(player.food); player.size = player.kaiju ? KAIJU_RULES.size : STAGES[player.stage].size * (getPlayableFish(player.species)?.sizeMultiplier ?? 1);
    if (species) {
      if (!player.dietSpecies?.includes(species.id)) (player.dietSpecies ??= []).push(species.id);
    }
    if (species?.toxic || toxicOverride) player.poison = { remaining: 6, damagePerSecond: 4 };
    else if (!player.poison) {
      const healing = rewards && kind !== 'bait' && Number.isFinite(value) && value > 0 && player.adaptation === 'good-digestion' ? ADAPTATION_RULES.mealHealing : 2;
      player.hp = Math.min(getPlayerMaxHp(player), player.hp + healing + (player.stage > previousStage ? 20 : 0));
    }
    if (!player.airborne && !player.seagullStruggle) player.depth = this.clampPlayerDepth(player, depthOf(player), !!player.fishing);
    const meals = player.recentMeals ??= [];
    meals.push({ id: ++this.sequence, at: this.time, kind, ...(species ? { species: species.id } : {}), growth: value, healed: Math.max(0, player.hp - healthBefore), toxic: species?.toxic === true || toxicOverride });
    if (meals.length > 6) meals.splice(0, meals.length - 6);
    if (rewards) {
      if (player.challenges) recordChallengeMeal(player.challenges, meals[meals.length - 1]);
      const earned = Math.max(0, Math.floor(value));
      const run = this.runs.get(player.id);
      player.runCoins = (player.runCoins ?? 0) + earned;
      if (run && earned > 0) this.rewards.push({ playerId: player.id, runId: run.id, sequence: ++run.sequence, coins: earned, xp: earned });
    }
    if (kind === 'castaway' && rewards && player.alive && !player.kaiju) {
      this.releaseFishing(player); this.releaseNet(player); this.clearSeagullTargets(player.id);
      this.kaiju.mutate(player, this.time);
    }
  }

  private kill(player: Player, reason: string): void {
    player.hp = 0; player.alive = false; player.boosting = false; player.deathReason = reason; player.poison = null;
    this.releaseFishing(player); this.releaseNet(player); this.clearSeagullTargets(player.id);
    player.airborne = null; player.seagullStruggle = null;
    if (player.kaiju) player.kaiju.atomicUntil = 0;
  }

  private updatePoison(player: Player, dt: number): void {
    if (!player.poison) return;
    const elapsed = Math.min(dt, player.poison.remaining);
    player.hp = Math.max(0, player.hp - elapsed * player.poison.damagePerSecond);
    player.poison.remaining = Math.max(0, player.poison.remaining - dt);
    if (player.hp <= 0) this.kill(player, '誤食有毒河魨，中毒身亡');
    else if (player.poison.remaining <= 0.000001) player.poison = null;
  }

  private recordZone(player: Player): void {
    const zone = getZone(Math.max(0, depthOf(player)));
    if (!player.visitedZones?.includes(zone.id)) (player.visitedZones ??= []).push(zone.id);
  }

  private startInjuryResponse(creature: Food | Predator, source: Threat, responseProfile?: InjuryResponseProfile): void {
    this.deepHunts.delete(creature.id);
    const sourceKind = this.threatKind(source);
    const sperm = creature.species === 'sperm-whale' && 'diveState' in creature;
    const canDefend = sperm && (creature.hp ?? 1) > (creature.maxHp ?? 1) * SPERM_DEFENSE_RULES.healthyFraction && creature.diveState?.phase === 'foraging' && creature.diveState.remaining > SPERM_DEFENSE_RULES.forageReserveSeconds && source.size <= creature.size * SPERM_DEFENSE_RULES.threatRatio;
    const existing = this.injuryResponses.get(creature.id);
    // Repeated bites cannot renew a burst or its recovery. A new assailant still updates the escape bearing.
    if (existing && this.time - existing.startedAt < existing.profile.cooldownSeconds) {
      existing.sourceId = source.id;
      existing.sourceKind = sourceKind;
      existing.awayAngle = Math.atan2(creature.y - source.y, creature.x - source.x);
      if (sperm && !canDefend) { existing.profile = { ...getInjuryResponseProfile(creature), mode: 'flee' }; existing.diveEscape = true; existing.hit = true; }
      if (this.time - existing.startedAt >= existing.profile.burstSeconds) existing.recoveryUntil = Math.max(existing.recoveryUntil, this.time + 0.8);
      return;
    }
    const profile = responseProfile ?? (canDefend ? { ...getInjuryResponseProfile(creature), mode: 'defend' as const, burstSeconds: SPERM_DEFENSE_RULES.attackSeconds } : getInjuryResponseProfile(creature));
    this.injuryResponses.set(creature.id, {
      startedAt: this.time, recoveryUntil: this.time + profile.burstSeconds + profile.recoverySeconds, sourceId: source.id, sourceKind, awayAngle: Math.atan2(creature.y - source.y, creature.x - source.x),
      speed: profile.cruiseSpeed, profile, hit: false, diveEscape: sperm && !canDefend,
    });
    creature.behavior = { state: profile.mode === 'defend' ? 'warning' : 'fleeing', remaining: profile.mode === 'defend' ? INJURY_RESPONSE_RULES.warningSeconds : profile.burstSeconds, targetId: source.id, targetKind: sourceKind };
    creature.huntState = { phase: profile.mode === 'defend' ? 'warning' : 'fleeing', remaining: creature.behavior.remaining, targetId: source.id, targetKind: sourceKind };
  }

  private activeInjury(creature: Food | Predator): InjuryResponse | undefined {
    const response = this.injuryResponses.get(creature.id);
    if (!response) return;
    const elapsed = this.time - response.startedAt;
    if (elapsed >= response.profile.cooldownSeconds && this.time >= response.recoveryUntil) this.injuryResponses.delete(creature.id);
    const source = this.resolveThreat(response.sourceId, response.sourceKind);
    if (!source || ('alive' in source && !this.freeForNet(source))) response.sourceId = null;
    if (source && response.profile.mode === 'defend' && distance(creature, source) > INK_RULES.closeSenseDistance && isSightBlocked(creature, source, this.inkClouds)) response.sourceId = null;
    if (this.time >= response.recoveryUntil) {
      if (creature.behavior) { creature.behavior.state = 'idle'; creature.behavior.remaining = 0; creature.behavior.targetId = null; }
      creature.huntState = null;
      return;
    }
    const recovering = elapsed >= response.profile.burstSeconds || (response.profile.mode === 'defend' && !response.sourceId);
    creature.behavior = {
      state: recovering ? 'recovering' : response.profile.mode === 'defend' ? (elapsed < INJURY_RESPONSE_RULES.warningSeconds ? 'warning' : 'attacking') : 'fleeing',
      remaining: Math.max(0, recovering ? response.recoveryUntil - this.time : (response.profile.mode === 'defend' && elapsed < INJURY_RESPONSE_RULES.warningSeconds ? INJURY_RESPONSE_RULES.warningSeconds : response.profile.burstSeconds) - elapsed),
      targetId: recovering ? null : response.sourceId,
      targetKind: recovering || !response.sourceId ? null : response.sourceKind,
    };
    creature.huntState = { phase: recovering ? 'recovering' : creature.behavior.state === 'attacking' ? 'striking' : creature.behavior.state === 'warning' ? 'warning' : 'fleeing', remaining: creature.behavior.remaining, targetId: creature.behavior.targetId, targetKind: creature.behavior.targetKind ?? null };
    return response;
  }

  /** Turn towards a safe corridor before advancing. No edge reflection is overwritten by an away vector. */
  private steerCreature(creature: Food | Predator, desiredAngle: number, speed: number, turnRate: number, dt: number, verticalSpeed = 0, approachSeafloor = false): void {
    const species = getSpecies(creature.species);
    const previous = { x: creature.x, y: creature.y, depth: depthOf(creature) };
    const margin = Math.max(45, creature.size * (species?.locomotion === 'dive-cycle' ? 1.2 : 1)), yMargin = Math.max(65, margin);
    const minDepth = species?.minDepth ?? SURFACE_DEPTH;
    const floorAt = (x: number, y: number) => species ? creatureSeafloorLimit(species, creature.size, x, y) : seafloorDepth(x, y) - 10;
    const maxDepthAt = (x: number, y: number) => Math.min(species?.maxDepth ?? MAX_DEPTH, floorAt(x, y));
    const currentMaximum = maxDepthAt(previous.x, previous.y);
    const ascentSpeed = Math.min(32, getInjuryResponseProfile(creature).verticalSpeed);
    // Leave room to turn above rising terrain instead of diving into a local seabed pocket.
    if (!approachSeafloor && species && !species.benthic && species.locomotion !== 'dive-cycle' && currentMaximum - previous.depth < 55 && previous.depth > minDepth) verticalSpeed = Math.min(verticalSpeed, -ascentSpeed);
    const desiredDepth = clamp(previous.depth + verticalSpeed * dt, minDepth, Math.max(minDepth, currentMaximum));
    let nextDepth = previous.depth + clamp(desiredDepth - previous.depth, -Math.max(12, Math.abs(verticalSpeed)) * dt, Math.max(12, Math.abs(verticalSpeed)) * dt);
    const legal = (angle: number, length: number, planning = false): boolean => {
      for (const fraction of [0.5, 1]) {
        const x = previous.x + Math.cos(angle) * length * fraction, y = previous.y + Math.sin(angle) * length * fraction;
        if (x < margin || x > WORLD.width - margin || y < yMargin || y > WORLD.height - yMargin) return false;
        const maximum = maxDepthAt(x, y);
        if (maximum < minDepth) return false;
        if (species?.benthic) {
          const bottom = seafloorDepth(x, y) - 8;
          if (bottom < minDepth || bottom > species.maxDepth || Math.abs(bottom - previous.depth) > Math.max(12, speed) * (length / Math.max(speed, 1)) + 0.001) return false;
        } else {
          const depth = planning ? Math.max(minDepth, nextDepth - ascentSpeed * length / Math.max(speed, 1) * fraction) : nextDepth;
          if (depth > maximum + 1e-6 && maximum < currentMaximum - 1e-6) return false;
        }
      }
      return true;
    };
    const currentAngle = (creature.angle ?? 0) + (creature.kind === 'crab' ? Math.PI / 2 : 0);
    const lookahead = Math.max(45, speed * INJURY_RESPONSE_RULES.obstacleLookaheadSeconds);
    let chosen = desiredAngle;
    const route = this.escapeRoutes.get(creature.id);
    if (route && this.time < route.until && legal(route.angle, Math.max(1, speed * dt), true)) chosen = route.angle;
    else if (!legal(chosen, lookahead, true)) {
      let best = -Infinity;
      for (let i = 0; i < 32; i++) {
        const angle = i * Math.PI / 16;
        if (!legal(angle, lookahead, true)) continue;
        const score = Math.cos(angle - desiredAngle) + Math.cos(angle - currentAngle) * 0.15;
        if (score > best) { best = score; chosen = angle; }
      }
      if (best === -Infinity) {
        for (let i = 0; i < 32; i++) {
          const angle = i * Math.PI / 16;
          if (legal(angle, Math.max(1, speed * dt), true)) { chosen = angle; break; }
        }
      }
      this.escapeRoutes.set(creature.id, { angle: chosen, until: this.time + 3 });
    }
    const turn = Math.atan2(Math.sin(chosen - currentAngle), Math.cos(chosen - currentAngle));
    const angle = currentAngle + clamp(turn, -turnRate * dt, turnRate * dt);
    creature.angle = angle - (creature.kind === 'crab' ? Math.PI / 2 : 0);
    const move = speed * dt;
    if (approachSeafloor && species && !species.benthic) {
      // Follow the actual rising floor while approaching bottom prey. Planning
      // can assume an ascent, so execute that ascent too rather than repeatedly
      // selecting a corridor whose first step is blocked by the old depth.
      let corridorMaximum = currentMaximum;
      for (const fraction of [.5, 1]) corridorMaximum = Math.min(corridorMaximum, maxDepthAt(previous.x + Math.cos(angle) * move * fraction, previous.y + Math.sin(angle) * move * fraction));
      const safeDepth = Math.max(minDepth, Math.min(nextDepth, corridorMaximum));
      nextDepth = Math.max(previous.depth - Math.max(12, ascentSpeed) * dt, safeDepth);
    }
    if (legal(angle, move)) {
      creature.x += Math.cos(angle) * move; creature.y += Math.sin(angle) * move;
      creature.depth = species?.benthic ? seafloorDepth(creature.x, creature.y) - 8 : nextDepth;
    } else creature.depth = nextDepth;
    if ('value' in creature) creature.pitch = Math.atan2(previous.depth - depthOf(creature), Math.hypot(creature.x - previous.x, creature.y - previous.y));
  }

  private updateInjuryResponse(creature: Food | Predator, dt: number, horizontalOnly = false): boolean {
    const response = this.activeInjury(creature);
    if (!response) return false;
    const profile = response.profile, behavior = creature.behavior!;
    const source = this.resolveThreat(response.sourceId, response.sourceKind);
    if (source) response.awayAngle = Math.atan2(creature.y - source.y, creature.x - source.x);
    const defending = behavior.state === 'attacking' || behavior.state === 'warning';
    const desired = defending && source ? response.awayAngle + Math.PI : response.awayAngle;
    const sizeSpeed = getEscapeSizeMultiplier(creature);
    const targetSpeed = behavior.state === 'warning' ? 0 : (behavior.state === 'recovering' ? profile.cruiseSpeed + (profile.escapeSpeed - profile.cruiseSpeed) * INJURY_RESPONSE_RULES.recoverySpeedFraction : profile.escapeSpeed) * sizeSpeed;
    response.speed += clamp(targetSpeed - response.speed, -profile.acceleration * sizeSpeed * dt, profile.acceleration * sizeSpeed * dt);
    let vertical = source ? clamp((depthOf(creature) - depthOf(source)) * (defending ? -1 : 1), -profile.verticalSpeed, profile.verticalSpeed) : 0;
    // A disturbed whale shark can angle gently into deeper water instead of tracing a flat circle.
    if (creature.species === 'whale-shark' && !defending && behavior.state === 'fleeing') vertical = Math.max(22, vertical);
    const originalDepth = depthOf(creature);
    this.steerCreature(creature, desired, response.speed, profile.turnRate, dt, horizontalOnly ? 0 : vertical);
    if (horizontalOnly) creature.depth = originalDepth;
    if (behavior.state === 'attacking' && source && !response.hit && distance(creature, source) < creature.size * (creature.species === 'sperm-whale' ? 0.85 : 1) + source.size + 5) {
      if (!('alive' in source)) { this.damageCreature(creature, source, creature.species === 'sperm-whale' ? SPERM_DEFENSE_RULES.damage : Math.max(12, creature.size * 0.2), false); response.hit = true; }
      else if ('value' in creature && this.freeForNet(source)) {
        this.damage(source, creature.species === 'sperm-whale' ? '被抹香鯨防禦撞擊' : `被${getSpecies(creature.species)?.name ?? (creature.kind === 'crab' ? '岩礁蟹' : '海洋生物')}防禦反擊`, creature, creature.species === 'sperm-whale' ? SPERM_DEFENSE_RULES.damage : PREY_RULES.damage, 24);
        response.hit = true;
      }
    }
    return true;
  }

  private startOctopusEscape(octopus: Food, threat: Threat): void {
    if (octopus.species && octopus.species !== 'reef-octopus') return;
    const behavior = octopus.behavior ??= { state: 'idle', remaining: 0, targetId: null };
    if (behavior.state !== 'idle') return;
    behavior.state = 'fleeing'; behavior.remaining = PREY_RULES.octopusJetSeconds; behavior.targetId = threat.id; behavior.targetKind = this.threatKind(threat);
    this.emitInk(octopus);
  }

  private canHuntDeep(creature: Food | Predator, target: Player): boolean {
    const profile = getDeepPredatorProfile(creature);
    if (!profile || !this.freeForNet(target) || target.invulnerable > 0 || depthOf(target) < DEEP_PREDATOR_RULES.minimumDepth) return false;
    if (Math.abs(depthOf(creature) - depthOf(target)) > profile.depthRange || distance(creature, target) > profile.senseRange * 1.75) return false;
    if (distance(creature, target) > INK_RULES.closeSenseDistance && isSightBlocked(creature, target, this.inkClouds)) return false;
    const samples = Math.max(1, Math.ceil(distance(creature, target) / 25));
    for (let i = 1; i < samples; i++) {
      const t = i / samples, x = creature.x + (target.x - creature.x) * t, y = creature.y + (target.y - creature.y) * t;
      if (depthOf(creature) + (depthOf(target) - depthOf(creature)) * t + 5 >= seafloorDepth(x, y)) return false;
    }
    return true;
  }

  private damageDeep(creature: Food | Predator, target: Player, source: Vec = creature): void {
    if (!this.freeForNet(target)) return;
    this.damage(target, `被${getSpecies(creature.species)?.name ?? '深海捕食者'}捕食`, source, getDeepPredatorDamage(creature, target));
  }

  private clearCreatureSight(a: Creature, b: Threat): boolean {
    const d = distance(a, b);
    if (d > INK_RULES.closeSenseDistance && isSightBlocked(a, b, this.inkClouds)) return false;
    const samples = Math.max(1, Math.ceil(d / 35));
    for (let i = 1; i < samples; i++) {
      const t = i / samples, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      if (depthOf(a) + (depthOf(b) - depthOf(a)) * t + 5 >= seafloorDepth(x, y)) return false;
    }
    return true;
  }

  private recordBloodScent(source: Threat): void {
    const maximum = 'alive' in source ? PLAYER_MAX_HP : source.maxHp ?? 0;
    if (!(source.hp! > 0) || source.hp! > maximum * BLOOD_SCENT_RULES.healthFraction) return;
    source.bleedingUntil = this.time + BLOOD_SCENT_RULES.lifetime;
    // Capture the wound location once. Swimming and poison ticks never move or renew it.
    this.bloodScents.set(source.id, {sourceId: source.id, sourceKind: this.threatKind(source), createdAt: this.time, expiresAt: source.bleedingUntil, x: source.x, y: source.y, depth: depthOf(source)});
    if (this.bloodScents.size > BLOOD_SCENT_RULES.maxSources) {
      const oldest = [...this.bloodScents.values()].sort((a,b) => a.createdAt-b.createdAt)[0];
      this.bloodScents.delete(oldest.sourceId);
    }
  }

  private stopScentSearch(creature: Creature): void {
    this.scentSearches.delete(creature.id);
    if (creature.huntState?.phase === 'investigating') {
      creature.huntState = null;
      creature.behavior = {state: 'idle', remaining: 0, targetId: null, targetKind: null};
    }
  }

  private pruneBloodScents(): void {
    for (const [id, mark] of this.bloodScents) {
      const source = this.resolveThreat(id, mark.sourceKind);
      if (!source || mark.expiresAt <= this.time || !hasBleedingWound(source, this.time)) this.bloodScents.delete(id);
    }
    for (const [key, until] of this.scentVisits) if (until <= this.time) this.scentVisits.delete(key);
    for (const id of this.scentSearches.keys()) if (!this.predators.some(predator => predator.id === id)) this.scentSearches.delete(id);
  }

  private updateScentSearch(shark: Predator, dt: number): boolean {
    const diet = getFoodWebProfile(shark);
    if (!isBloodScentHunter(shark) || !diet || this.injuryResponses.has(shark.id) || this.foodHunts.has(shark.id) || (this.npcSatedUntil.get(shark.id) ?? 0) > this.time) {
      this.stopScentSearch(shark); return false;
    }
    const visiblePlayer = [...this.players.values()].some(player => this.freeForNet(player) && player.invulnerable <= 0
      && player.size <= shark.size * 1.15 && distance(shark, player) <= diet.senseRange
      && Math.abs(depthOf(player)-depthOf(shark)) <= diet.depthRange && this.clearCreatureSight(shark, player));
    const visiblePrey = selectPrey(shark, [...this.foods, ...this.predators], this.inkClouds);
    if (visiblePlayer || (visiblePrey && this.clearCreatureSight(shark, visiblePrey))) {
      this.stopScentSearch(shark);
      // A real nearby animal wins over a stale chemical cue, even between acquisition scans.
      if (visiblePrey) { this.nextForageScan.delete(shark.id); return this.updateFoodHunt(shark, dt); }
      return false;
    }
    let search = this.scentSearches.get(shark.id);
    if (!search) {
      const candidates = [...this.bloodScents.values()].filter(mark => {
        const source = this.resolveThreat(mark.sourceId, mark.sourceKind);
        return !!source && !this.scentVisits.has(`${shark.id}:${mark.sourceId}:${mark.createdAt}`) && canSmellBlood(shark, source, mark, this.time);
      }).sort((a,b) => distance(shark,a)-distance(shark,b));
      const mark = candidates[0];
      if (!mark) return false;
      search = {mark: {...mark}, remaining: BLOOD_SCENT_RULES.searchSeconds, arrived: 0};
      this.scentSearches.set(shark.id, search);
      this.scentVisits.set(`${shark.id}:${mark.sourceId}:${mark.createdAt}`, mark.expiresAt);
    }
    const source = this.resolveThreat(search.mark.sourceId, search.mark.sourceKind);
    search.remaining -= dt;
    if (!source || !this.bloodScents.has(source.id) || !canSmellBlood(shark, source, search.mark, this.time) || search.remaining <= 0) {
      this.stopScentSearch(shark); return false;
    }
    const d = distance(shark, search.mark);
    if (d <= BLOOD_SCENT_RULES.arrivalDistance) search.arrived += dt;
    if (search.arrived >= BLOOD_SCENT_RULES.arrivalSeconds) { this.stopScentSearch(shark); return false; }
    const angle = Math.atan2(search.mark.y-shark.y, search.mark.x-shark.x);
    const speed = d <= BLOOD_SCENT_RULES.arrivalDistance ? 0 : Math.min(BLOOD_SCENT_RULES.searchSpeed, diet.chaseSpeed, d*2);
    this.steerCreature(shark, angle, speed, 2.1, dt, clamp(depthOf(search.mark)-depthOf(shark), -65, 65));
    shark.huntState = {phase: 'investigating', remaining: search.remaining, targetId: source.id, targetKind: search.mark.sourceKind};
    shark.behavior = {state: 'idle', remaining: search.remaining, targetId: source.id, targetKind: search.mark.sourceKind};
    // Searching itself never damages; sight and existing real contact attacks handle that.
    return true;
  }

  private selectForagePrey(creature: Creature): Creature | undefined {
    const candidates = [...this.foods, ...this.predators];
    const nearest = selectPrey(creature, candidates, this.inkClouds);
    if (creature.species !== 'sperm-whale') return nearest;
    const squid = selectPrey(creature, this.foods.filter(food => food.kind === 'squid'), this.inkClouds);
    if (squid && this.clearCreatureSight(creature, squid) && (!nearest || distance(creature,squid)-getEffectiveFoodWebSize(squid) <= distance(creature,nearest)-getEffectiveFoodWebSize(nearest)+180)) return squid;
    return nearest;
  }

  private playerHuntHasPriority(creature: Creature, prey: Creature): boolean {
    if (this.proactiveHunts.has(creature.id) || this.deepHunts.has(creature.id) || ('tentacleAttack' in creature && creature.tentacleAttack && creature.tentacleAttack.phase !== 'cooldown' && (creature.tentacleAttack.targetKind ?? 'player') === 'player')) return true;
    const deep = getDeepPredatorProfile(creature);
    const proactive = getProactivePredatorProfile(creature);
    if (!proactive && !deep && creature.kind !== 'shark' && !isTentacleSquid(creature.species)) return false;
    const preyDistance = distance(creature, prey) - getEffectiveFoodWebSize(prey);
    return [...this.players.values()].some(player => {
      if (!this.freeForNet(player) || player.invulnerable > 0 || !this.clearCreatureSight(creature, player)) return false;
      if (proactive) return this.canHuntProactive(creature, player, true) && distance(creature, player) - player.size <= preyDistance;
      if (deep && depthOf(creature) >= DEEP_PREDATOR_RULES.minimumDepth && !this.canHuntDeep(creature, player)) return false;
      if ((creature.kind === 'shark' || creature.kind === 'angler') && Math.abs(depthOf(creature) - depthOf(player)) > (creature.kind === 'shark' ? getFoodWebProfile(creature)?.depthRange ?? 160 : 70)) return false;
      if (creature.kind === 'shark' && player.size > creature.size * 1.15 && distance(creature, player) < 200) return true;
      const range = deep?.senseRange ?? (creature.kind === 'shark' ? getFoodWebProfile(creature)?.senseRange ?? 380 : getSquidTentacleReach(creature));
      return player.size < creature.size * 1.1 && distance(creature, player) <= range && distance(creature, player) - player.size <= preyDistance;
    });
  }

  private alertPrey(hunter: Creature, prey: Creature): void {
    if (distance(hunter, prey) > 160 + getEffectiveFoodWebSize(prey) + getEffectiveFoodWebSize(hunter) * 0.6 || !this.clearCreatureSight(prey, hunter)) return;
    let alert = this.preyAlerts.get(prey.id);
    if (!alert) { alert = { hunterId: hunter.id, at: this.time, nextAt: this.time + 0.25 }; this.preyAlerts.set(prey.id, alert); }
    if (this.time < alert.nextAt || this.injuryResponses.has(prey.id)) return;
    alert.nextAt = this.time + 3;
    this.foodHunts.delete(prey.id); this.deepHunts.delete(prey.id);
    this.proactiveHunts.delete(prey.id);
    if ('tentacleAttack' in prey && prey.tentacleAttack && prey.tentacleAttack.phase !== 'cooldown') { prey.tentacleAttack.phase = 'cooldown'; prey.tentacleAttack.elapsed = 0; }
    const profile = getInjuryResponseProfile(prey);
    this.startInjuryResponse(prey, hunter, { ...profile, mode: 'flee', escapeSpeed: Math.max(profile.cruiseSpeed, profile.escapeSpeed * 0.65), burstSeconds: 1.5, recoverySeconds: 0.6, cooldownSeconds: 3 });
    const response = this.injuryResponses.get(prey.id); if (response) response.alertOnly = true;
  }

  private feedNpc(hunter: Creature): void {
    const profile = getFoodWebProfile(hunter);
    this.npcSatedUntil.set(hunter.id, this.time + (profile?.satietySeconds ?? 10));
    const hunt: FoodHunt = { phase: 'sated', remaining: profile?.satietySeconds ?? 10, targetId: null, targetKind: null, elapsed: 0, hit: true };
    this.foodHunts.set(hunter.id, hunt);
    hunter.huntState = { phase: 'sated', remaining: hunt.remaining, targetId: null, targetKind: null };
    hunter.behavior = { state: 'recovering', remaining: hunt.remaining, targetId: null, targetKind: null };
  }

  private cancelNpcTentacle(creature: Creature): void {
    if ('tentacleAttack' in creature && creature.tentacleAttack && creature.tentacleAttack.phase !== 'cooldown' && creature.tentacleAttack.targetKind && creature.tentacleAttack.targetKind !== 'player') {
      creature.tentacleAttack.phase = 'cooldown'; creature.tentacleAttack.elapsed = 0;
    }
  }

  private updateFoodHunt(creature: Creature, dt: number, horizontalOnly = false): boolean {
    const profile = getFoodWebProfile(creature);
    if (!profile?.preySpecies.length || this.injuryResponses.has(creature.id)) return false;
    if ('tentacleAttack' in creature && creature.tentacleAttack && (creature.tentacleAttack.targetKind ?? 'player') === 'player' && creature.tentacleAttack.phase !== 'cooldown') return false;
    let hunt = this.foodHunts.get(creature.id);
    if (!hunt && (this.npcSatedUntil.get(creature.id) ?? 0) > this.time) {
      hunt = { phase: 'sated', remaining: this.npcSatedUntil.get(creature.id)! - this.time, targetId: null, targetKind: null, elapsed: 0, hit: true };
      this.foodHunts.set(creature.id, hunt);
    }
    if (!hunt) {
      if (creature.behavior && creature.behavior.state !== 'idle') return false;
      if ((this.nextForageScan.get(creature.id) ?? 0) > this.time) return false;
      this.nextForageScan.set(creature.id, this.time + 0.6 + (creature.id.length % 5) * 0.05);
      const prey = this.selectForagePrey(creature);
      if (!prey || this.playerHuntHasPriority(creature, prey) || !this.clearCreatureSight(creature, prey)) return false;
      hunt = { phase: 'warning', remaining: 0.6, targetId: prey.id, targetKind: this.threatKind(prey) as 'food' | 'predator', elapsed: 0, hit: false };
      this.foodHunts.set(creature.id, hunt); this.deepHunts.delete(creature.id);
    }
    if (hunt.phase === 'sated' || hunt.phase === 'recovering') {
      hunt.remaining -= dt;
      if ('tentacleAttack' in creature && creature.tentacleAttack) this.updateTentacleAttack(creature as Food, dt);
      if (hunt.remaining <= 0) { this.foodHunts.delete(creature.id); creature.huntState = null; creature.behavior = { state: 'idle', remaining: 0, targetId: null }; }
      else { creature.huntState = { phase: hunt.phase, remaining: hunt.remaining, targetId: null, targetKind: null }; creature.behavior = { state: 'recovering', remaining: hunt.remaining, targetId: null }; }
      if (!horizontalOnly) this.steerCreature(creature, creature.angle ?? 0, Math.min(12, profile.chaseSpeed), 1.5, dt);
      return true;
    }
    const resolved = this.resolveThreat(hunt.targetId, hunt.targetKind ?? 'food'), prey = resolved && !('alive' in resolved) ? resolved : undefined;
    if (!prey || !canPreyOn(creature, prey) || distance(creature, prey) > (profile.senseRange + getEffectiveFoodWebSize(creature)) * 1.75 || Math.abs(depthOf(creature) - depthOf(prey)) > profile.depthRange || !this.clearCreatureSight(creature, prey)) {
      this.cancelNpcTentacle(creature);
      hunt.phase = 'recovering'; hunt.remaining = 2; hunt.targetId = null; hunt.targetKind = null; creature.huntState = { phase: 'recovering', remaining: 2, targetId: null, targetKind: null }; return true;
    }
    this.alertPrey(creature, prey);
    hunt.elapsed += dt; hunt.remaining -= dt;
    if (hunt.elapsed >= 7) { this.cancelNpcTentacle(creature); hunt.phase = 'recovering'; hunt.remaining = 2; hunt.targetId = null; hunt.targetKind = null; return true; }
    if (hunt.phase === 'warning' && hunt.remaining <= 0) { hunt.phase = 'chasing'; hunt.remaining = 6; }
    const targetAngle = Math.atan2(prey.y - creature.y, prey.x - creature.x);
    if (profile.attackMode === 'tentacles' && 'value' in creature && hunt.phase !== 'warning' && distance(creature, prey) < getSquidTentacleReach(creature) + creature.size * 0.55) {
      if (!creature.tentacleAttack) this.beginTentacleAttack(creature, prey, hunt.targetKind!);
      this.updateTentacleAttack(creature, dt);
      const state = creature.tentacleAttack;
      if (this.foodHunts.get(creature.id) === hunt) creature.huntState = { phase: state?.phase === 'aiming' ? 'warning' : state?.phase === 'extending' ? 'striking' : 'recovering', remaining: state ? Math.max(0, SQUID_RULES.aimingSeconds - state.elapsed) : 0, targetId: hunt.targetId, targetKind: hunt.targetKind };
      return true;
    }
    const previous = { x: creature.x, y: creature.y, depth: depthOf(creature) };
    const verticalGap = Math.abs(depthOf(prey)-depthOf(creature));
    const contactRadius = creature.size * .65 + prey.size * .55;
    const speed = hunt.phase === 'warning' ? 0 : horizontalOnly && verticalGap > contactRadius * .55
      ? Math.min(profile.chaseSpeed, Math.max(0, Math.hypot(prey.x-creature.x, prey.y-creature.y)-contactRadius*.45)*2)
      : profile.chaseSpeed;
    // A benthic prey can be approached down to the legal body clearance. The
    // ordinary cruising ascent buffer would otherwise make it unreachable.
    this.steerCreature(creature, targetAngle, speed, Math.min(3, getInjuryResponseProfile(creature).turnRate + 0.5), dt, horizontalOnly ? 0 : clamp(depthOf(prey) - depthOf(creature), -70, 70), getSpecies(prey.species)?.benthic === true);
    if (horizontalOnly) creature.depth = previous.depth;
    if (hunt.phase !== 'warning' && segmentIntersectsSphere(previous, creature, prey, creature.size * 0.65 + prey.size * 0.55)) {
      const killed = this.damageCreature(creature, prey, Math.max(8, Math.min(90, getEffectiveFoodWebSize(creature) * 0.3)), true);
      if (killed) this.feedNpc(creature);
      else { hunt.phase = 'recovering'; hunt.remaining = 0.9; }
      hunt.hit = true;
    }
    if (this.foodHunts.get(creature.id) === hunt) {
      creature.huntState = { phase: hunt.hit && hunt.phase === 'recovering' ? 'striking' : hunt.phase, remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId, targetKind: hunt.targetKind };
      creature.behavior = { state: hunt.phase === 'warning' ? 'warning' : hunt.phase === 'recovering' ? 'recovering' : 'attacking', remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId, targetKind: hunt.targetKind };
    }
    return true;
  }

  private updateDeepPredation(creature: Food | Predator, dt: number): boolean {
    const profile = getDeepPredatorProfile(creature);
    if (!profile || profile.attack !== 'contact' || depthOf(creature) < DEEP_PREDATOR_RULES.minimumDepth) return false;
    let hunt = this.deepHunts.get(creature.id);
    if (!hunt) {
      const targets = [...this.players.values()].filter(player => player.size < creature.size * 1.1 && distance(creature, player) <= profile.senseRange && this.canHuntDeep(creature, player));
      targets.sort((a, b) => distance(creature, a) - distance(creature, b));
      if (!targets[0]) return false;
      hunt = { phase: 'warning', remaining: DEEP_PREDATOR_RULES.warningSeconds, targetId: targets[0].id, direction: { x: 0, y: 0, depth: 0 }, hit: false };
      this.deepHunts.set(creature.id, hunt);
    }
    let target = hunt.targetId ? this.players.get(hunt.targetId) : undefined;
    if (hunt.phase !== 'recovering' && (!target || !this.canHuntDeep(creature, target))) {
      hunt.phase = 'recovering'; hunt.remaining = DEEP_PREDATOR_RULES.recoverySeconds; hunt.targetId = null; target = undefined;
    }
    hunt.remaining -= dt;
    if (hunt.remaining <= 1e-8) {
      if (hunt.phase === 'warning' && target) {
        const d = distance(creature, target) || 1;
        hunt.direction = { x: (target.x - creature.x) / d, y: (target.y - creature.y) / d, depth: (depthOf(target) - depthOf(creature)) / d };
        hunt.phase = 'attacking'; hunt.remaining = DEEP_PREDATOR_RULES.attackSeconds;
      } else if (hunt.phase === 'attacking') { hunt.phase = 'recovering'; hunt.remaining = DEEP_PREDATOR_RULES.recoverySeconds; hunt.targetId = null; }
      else {
        this.deepHunts.delete(creature.id); creature.behavior = { state: 'idle', remaining: 0, targetId: null }; creature.huntState = null; return true;
      }
    }
    const previous = { x: creature.x, y: creature.y, depth: depthOf(creature) };
    const desired = hunt.phase === 'warning' && target ? Math.atan2(target.y - creature.y, target.x - creature.x) : hunt.phase === 'attacking' ? Math.atan2(hunt.direction.y, hunt.direction.x) : creature.angle ?? 0;
    const speed = hunt.phase === 'warning' ? 0 : hunt.phase === 'attacking' ? profile.speed * Math.hypot(hunt.direction.x, hunt.direction.y) : 12;
    const vertical = hunt.phase === 'attacking' ? clamp((hunt.direction.depth ?? 0) * profile.speed, -profile.verticalSpeed, profile.verticalSpeed) : 0;
    this.steerCreature(creature, desired, speed, profile.turnRate, dt, vertical);
    if (hunt.phase === 'attacking' && target && !hunt.hit && segmentIntersectsSphere(previous, creature, target, creature.size * 0.65 + target.size * 0.8)) {
      this.damageDeep(creature, target); hunt.hit = true; hunt.phase = 'recovering'; hunt.remaining = DEEP_PREDATOR_RULES.recoverySeconds; hunt.targetId = null;
    }
    creature.behavior = { state: hunt.phase, remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId };
    creature.huntState = { phase: hunt.phase === 'attacking' ? 'striking' : hunt.phase, remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId, targetKind: hunt.targetId ? 'player' : null };
    return true;
  }

  private canHuntProactive(creature: Creature, player: Player, acquiring = false): boolean {
    const profile = getProactivePredatorProfile(creature), species = getSpecies(creature.species);
    if (!profile || !canProactivelyHuntPlayer(creature, player) || !this.freeForNet(player) || player.invulnerable > 0) return false;
    if (species && (depthOf(creature) < species.minDepth || depthOf(creature) > species.maxDepth)) return false;
    if (Math.abs(depthOf(creature) - depthOf(player)) > profile.depthRange || distance(creature, player) > profile.senseRange * (acquiring ? 1 : 1.5)) return false;
    return this.clearCreatureSight(creature, player);
  }

  private updateProactivePredation(creature: Creature, dt: number): boolean {
    const profile = getProactivePredatorProfile(creature);
    if (!profile || this.foodHunts.has(creature.id) || (this.npcSatedUntil.get(creature.id) ?? 0) > this.time) return false;
    let hunt = this.proactiveHunts.get(creature.id);
    if (!hunt) {
      const targets = [...this.players.values()].filter(player => this.canHuntProactive(creature, player, true));
      targets.sort((a, b) => distance(creature, a) - a.size - distance(creature, b) + b.size);
      const target = targets[0];
      if (!target) return false;
      const npc = selectPrey(creature, [...this.foods, ...this.predators], this.inkClouds);
      if (npc && this.clearCreatureSight(creature, npc) && distance(creature, npc) - getEffectiveFoodWebSize(npc) < distance(creature, target) - target.size) return false;
      const close = distance(creature, target) <= profile.strikeRange;
      hunt = { phase: close ? 'warning' : 'chasing', remaining: close ? profile.warningSeconds : profile.chaseSeconds, targetId: target.id, direction: { x: 0, y: 0, depth: 0 }, hit: false };
      this.proactiveHunts.set(creature.id, hunt);
    }
    let target = hunt.targetId ? this.players.get(hunt.targetId) : undefined;
    if (hunt.phase !== 'recovering' && (!target || !this.canHuntProactive(creature, target))) {
      hunt.phase = 'recovering'; hunt.remaining = profile.recoverySeconds; hunt.targetId = null; target = undefined;
    }
    hunt.remaining -= dt;
    if (hunt.phase === 'chasing' && target && distance(creature, target) <= profile.strikeRange) { hunt.phase = 'warning'; hunt.remaining = profile.warningSeconds; }
    if (hunt.remaining <= 1e-8) {
      if (hunt.phase === 'warning' && target) {
        const d = distance(creature, target) || 1;
        hunt.direction = { x: (target.x - creature.x) / d, y: (target.y - creature.y) / d, depth: (depthOf(target) - depthOf(creature)) / d };
        hunt.phase = 'striking'; hunt.remaining = profile.strikeSeconds;
      } else if (hunt.phase === 'striking' || hunt.phase === 'chasing') { hunt.phase = 'recovering'; hunt.remaining = profile.recoverySeconds; hunt.targetId = null; target = undefined; }
      else {
        this.proactiveHunts.delete(creature.id); creature.huntState = null; creature.behavior = { state: 'idle', remaining: 0, targetId: null }; return true;
      }
    }
    const previous = { x: creature.x, y: creature.y, depth: depthOf(creature) };
    let desired = creature.angle ?? 0, speed = 12, vertical = 0;
    if (hunt.phase === 'warning' && target) { desired = Math.atan2(target.y - creature.y, target.x - creature.x); speed = 0; }
    else if (hunt.phase === 'chasing' && target) {
      const d = distance(creature, target) || 1;
      desired = Math.atan2(target.y - creature.y, target.x - creature.x);
      speed = profile.chaseSpeed * Math.hypot(target.x - creature.x, target.y - creature.y) / d;
      vertical = clamp((depthOf(target) - depthOf(creature)) / d * profile.chaseSpeed, -profile.verticalSpeed, profile.verticalSpeed);
    } else if (hunt.phase === 'striking') {
      desired = Math.atan2(hunt.direction.y, hunt.direction.x); speed = profile.strikeSpeed * Math.hypot(hunt.direction.x, hunt.direction.y);
      vertical = clamp((hunt.direction.depth ?? 0) * profile.strikeSpeed, -profile.verticalSpeed, profile.verticalSpeed);
    }
    this.steerCreature(creature, desired, speed, profile.turnRate, dt, vertical);
    if (hunt.phase === 'striking' && target && !hunt.hit && segmentIntersectsSphere(previous, creature, target, creature.size * 0.65 + target.size * 0.8)) {
      this.damage(target, `被${getSpecies(creature.species)?.name ?? '掠食魚'}突進咬傷`, creature, profile.damage);
      hunt.hit = true; hunt.phase = 'recovering'; hunt.remaining = profile.recoverySeconds; hunt.targetId = null;
      if (!target.alive) { this.proactiveHunts.delete(creature.id); this.feedNpc(creature); return true; }
    }
    creature.huntState = { phase: hunt.phase, remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId, targetKind: hunt.targetId ? 'player' : null };
    creature.behavior = { state: hunt.phase === 'chasing' || hunt.phase === 'striking' ? 'attacking' : hunt.phase, remaining: Math.max(0, hunt.remaining), targetId: hunt.targetId, targetKind: hunt.targetId ? 'player' : null };
    return true;
  }

  private emitInk(source: Food): void {
    if ((this.inkCooldowns.get(source.id) ?? -Infinity) > this.time) return;
    this.inkCooldowns.set(source.id, this.time + INK_RULES.cooldown);
    if (this.inkClouds.length >= INK_RULES.maxClouds) return;
    this.inkClouds.push({
      id: `ink-${++this.sequence}`, sourceId: source.id, x: source.x, y: source.y,
      depth: Math.max(SURFACE_DEPTH, depthOf(source) - Math.min(20, source.size * 0.4)),
      radius: INK_RULES.initialRadius, age: 0, lifetime: INK_RULES.lifetime,
    });
  }

  private startSquidEscape(food: Food, threat: Threat): void {
    if (food.tentacleAttack && food.tentacleAttack.phase !== 'cooldown') {
      food.tentacleAttack.phase = 'cooldown'; food.tentacleAttack.elapsed = 0;
      food.behavior = { state: 'recovering', remaining: SQUID_RULES.cooldownSeconds, targetId: null };
    }
    const behavior = food.behavior ??= { state: 'idle', remaining: 0, targetId: null };
    if (behavior.state === 'fleeing') return;
    if ((this.jetNextAt.get(food.id) ?? -Infinity) > this.time) {
      if (behavior.state === 'idle') {
        this.startInjuryResponse(food, threat, { ...getInjuryResponseProfile(food), mode: 'flee', escapeSpeed: 40, burstSeconds: 0 });
        food.behavior = { state: 'recovering', remaining: 3, targetId: null };
      }
      return;
    }
    food.behavior = { state: 'fleeing', remaining: SQUID_RULES.jetSeconds, targetId: threat.id, targetKind: this.threatKind(threat) };
    this.jetNextAt.set(food.id, this.time + SQUID_RULES.jetCooldown);
    this.emitInk(food);
  }

  private updateTentacleAttack(food: Food, dt: number): boolean {
    if (!isTentacleSquid(food.species)) return false;
    const state = food.tentacleAttack;
    if (state?.phase === 'cooldown') {
      state.elapsed += dt;
      if (state.elapsed >= SQUID_RULES.cooldownSeconds - 1e-8) food.tentacleAttack = undefined;
      return false;
    }
    if (state) {
      const target = this.resolveThreat(state.targetId, state.targetKind ?? 'player');
      if (!target || ('alive' in target ? !this.freeForNet(target) : !canPreyOn(food, target)) || !this.clearCreatureSight(food, target)) {
        state.phase = 'cooldown'; state.elapsed = 0;
        food.behavior = { state: 'recovering', remaining: SQUID_RULES.cooldownSeconds, targetId: null };
        return false;
      }
      if (state.phase === 'aiming') {
        food.angle = Math.atan2(target.y - food.y, target.x - food.x);
        food.pitch = 0; // Flexible arms aim in 3D while the long mantle stays level above the seabed.
        state.roots = getSquidTentacleRoots(food);
        state.origin = { x: (state.roots[0].x + state.roots[1].x) / 2, y: (state.roots[0].y + state.roots[1].y) / 2, depth: (depthOf(state.roots[0]) + depthOf(state.roots[1])) / 2 };
        const d = distance(state.origin, target), scale = Math.min(1, getSquidTentacleReach(food) / Math.max(1e-8, d));
        state.target = { x: state.origin.x + (target.x - state.origin.x) * scale, y: state.origin.y + (target.y - state.origin.y) * scale, depth: depthOf(state.origin) + (depthOf(target) - depthOf(state.origin)) * scale };
        state.elapsed += dt;
        if (state.elapsed >= SQUID_RULES.aimingSeconds - 1e-8) {
          state.elapsed = 0;
          if (isSquidTentaclePathClear(food, state)) { state.phase = 'extending'; food.behavior = { state: 'attacking', remaining: SQUID_RULES.extendingSeconds, targetId: target.id, targetKind: state.targetKind ?? 'player' }; }
          else { state.phase = 'cooldown'; food.behavior = { state: 'recovering', remaining: SQUID_RULES.cooldownSeconds, targetId: null }; }
        }
      } else if (state.phase === 'extending') {
        const previous = getSquidTentaclePose(food);
        state.elapsed = Math.min(SQUID_RULES.extendingSeconds, state.elapsed + dt);
        const next = getSquidTentaclePose(food);
        if (!state.hit && (!('alive' in target) || target.invulnerable <= 0) && next.some((arm, index) => segmentIntersectsSphere(previous[index].tip, arm.tip, target, arm.radius + target.size))) {
          if ('alive' in target) {
            const hp = target.hp;
            if (food.species === 'giant-squid') this.damageDeep(food, target, state.origin);
            else this.damage(target, '被魷魚觸腕擊中', state.origin, SQUID_RULES.damage, 24);
            state.hit = target.hp < hp;
          } else {
            const killed = this.damageCreature(food, target, Math.max(12, getEffectiveFoodWebSize(food) * 0.6), true);
            state.hit = true;
            if (killed) this.feedNpc(food);
          }
        }
        if (state.elapsed >= SQUID_RULES.extendingSeconds - 1e-8) { state.phase = 'retracting'; state.elapsed = 0; }
      } else {
        state.elapsed += dt;
        if (state.elapsed >= SQUID_RULES.retractingSeconds - 1e-8) { state.phase = 'cooldown'; state.elapsed = 0; food.behavior = { state: 'recovering', remaining: SQUID_RULES.cooldownSeconds, targetId: null }; }
      }
      if (!food.huntState || food.huntState.phase !== 'sated') food.huntState = { phase: state.phase === 'aiming' ? 'warning' : state.phase === 'extending' ? 'striking' : 'recovering', remaining: Math.max(0, SQUID_RULES.aimingSeconds - state.elapsed), targetId: target.id, targetKind: state.targetKind ?? 'player' };
      return true; // A firing squid holds its pose so the rendered roots and swept clubs agree.
    }
    if (food.behavior && food.behavior.state !== 'idle') return false;
    const eligible = [...this.players.values()].filter(player => this.freeForNet(player) && player.invulnerable <= 0 && player.size < food.size && distance(food, player) <= getSquidTentacleReach(food) + food.size * 0.7 && this.clearCreatureSight(food, player));
    eligible.sort((a, b) => distance(food, a) - distance(food, b));
    const target = eligible[0];
    if (!target) return false;
    this.beginTentacleAttack(food, target, 'player');
    return true;
  }

  private beginTentacleAttack(food: Food, target: Threat, targetKind: NPCTargetKind): void {
    food.angle = Math.atan2(target.y - food.y, target.x - food.x);
    food.pitch = 0;
    const roots = getSquidTentacleRoots(food);
    food.tentacleAttack = { phase: 'aiming', elapsed: 0, targetId: target.id, targetKind, roots, origin: { x: (roots[0].x + roots[1].x) / 2, y: (roots[0].y + roots[1].y) / 2, depth: (depthOf(roots[0]) + depthOf(roots[1])) / 2 }, target: { x: target.x, y: target.y, depth: depthOf(target) }, hit: false };
    food.behavior = { state: 'warning', remaining: SQUID_RULES.aimingSeconds, targetId: target.id, targetKind };
    food.huntState = { phase: 'warning', remaining: SQUID_RULES.aimingSeconds, targetId: target.id, targetKind };
  }

  private startJetEscape(food: Food, threat: Threat): void {
    const behavior = food.behavior ??= { state: 'idle', remaining: 0, targetId: null };
    if (behavior.state !== 'idle' || (this.jetNextAt.get(food.id) ?? -Infinity) > this.time) return;
    food.behavior = { state: 'fleeing', remaining: DIVE_RULES.jetSeconds, targetId: threat.id, targetKind: this.threatKind(threat) };
    this.jetNextAt.set(food.id, this.time + DIVE_RULES.jetCooldown);
  }

  private updateBreather(food: Food, species: Species, dt: number): void {
    const previous = { x: food.x, y: food.y, depth: depthOf(food) };
    const state = food.diveState ??= { phase: 'foraging', remaining: DIVE_RULES.foragingSeconds, targetDepth: previous.depth };
    if ((state.phase === 'ascending' || state.phase === 'breathing') && this.foodHunts.get(food.id)?.phase !== 'sated') { this.foodHunts.delete(food.id); food.huntState = null; }
    const injured = this.updateInjuryResponse(food, dt, true);
    const feeding = !injured && ((state.phase === 'foraging' && state.remaining > SPERM_DEFENSE_RULES.forageReserveSeconds) || this.foodHunts.get(food.id)?.phase === 'sated') && this.updateFoodHunt(food, dt, true);
    const response = this.injuryResponses.get(food.id);
    if (food.species === 'sperm-whale' && !injured && !feeding && state.phase === 'descending' && (this.nextDiveSearch.get(food.id) ?? 0) <= this.time) {
      this.nextDiveSearch.set(food.id, this.time + .8);
      // A local descending animal can adjust its foraging layer to nearby squid;
      // it cannot discover prey across the ocean or skip its return to breathe.
      const squid = this.foods.filter(prey => prey.kind === 'squid' && canPreyOn(food, prey)
        && Math.hypot(prey.x-food.x, prey.y-food.y) <= 700 && Math.abs(depthOf(prey)-previous.depth) <= 650
        && depthOf(prey) <= species.maxDepth && this.clearCreatureSight(food, prey))
        .sort((a,b) => distance(food,a)-getEffectiveFoodWebSize(a) - (distance(food,b)-getEffectiveFoodWebSize(b)))[0];
      if (squid) state.targetDepth = Math.max(previous.depth, Math.min(depthOf(squid), creatureSeafloorLimit(species, food.size, food.x, food.y)));
    }
    if (injured && response?.diveEscape && state.phase !== 'ascending' && state.phase !== 'breathing') {
      response.diveTarget ??= previous.depth + SPERM_DEFENSE_RULES.diveDistance;
      state.targetDepth = Math.min(species.maxDepth, response.diveTarget);
    } else if (feeding && state.phase === 'foraging') {
      const hunt = this.foodHunts.get(food.id), target = this.resolveThreat(hunt?.targetId ?? null, hunt?.targetKind ?? 'food');
      if (target) state.targetDepth = depthOf(target);
    }
    const behavior = food.behavior ??= { state: 'idle', remaining: 0, targetId: null };
    if (!injured && !feeding) behavior.remaining = Math.max(0, behavior.remaining - dt);
    if (!injured && !feeding && behavior.remaining <= 0) {
      if (behavior.state === 'fleeing') { behavior.state = 'recovering'; behavior.remaining = 3; }
      else behavior.state = 'idle';
      behavior.targetId = null;
    }
    let speed = food.kind === 'whale' ? 42 : 18;
    if (!injured && !feeding && behavior.state === 'fleeing') {
      const threat = behavior.targetId ? this.players.get(behavior.targetId) : undefined;
      if (threat) food.angle = Math.atan2(food.y - threat.y, food.x - threat.x);
      speed = food.kind === 'whale' ? 90 : 60;
    }
    if (state.phase === 'breathing') speed *= 0.35;
    if (!injured && !feeding) { food.x += Math.cos(food.angle ?? 0) * speed * dt; food.y += Math.sin(food.angle ?? 0) * speed * dt; }
    const margin = Math.max(65, food.size * 1.2);
    if (!injured && !feeding && (food.x < margin || food.x > WORLD.width - margin || food.y < margin || food.y > WORLD.height - margin || creatureSeafloorLimit(species, food.size, food.x, food.y) < previous.depth)) {
      food.x = previous.x; food.y = previous.y; food.angle = (food.angle ?? 0) + Math.PI * 0.7;
    }
    const maximum = Math.max(species.minDepth, Math.min(species.maxDepth, creatureSeafloorLimit(species, food.size, food.x, food.y)));
    const surface = Math.max(species.minDepth, DIVE_RULES.surfaceDepth);
    if (state.phase === 'breathing' || state.phase === 'foraging') {
      state.remaining = Math.max(0, state.remaining - dt);
      if (state.remaining <= 1e-8) {
        if (state.phase === 'foraging') { state.phase = 'ascending'; state.targetDepth = surface; }
        else { state.phase = 'descending'; state.targetDepth = Math.max(surface, maximum * (0.65 + this.random() * 0.2)); }
      }
    }
    const verticalSpeed = food.kind === 'whale' ? DIVE_RULES.whaleVerticalSpeed : DIVE_RULES.turtleVerticalSpeed;
    const target = clamp(state.targetDepth, surface, maximum);
    food.depth = clamp(previous.depth + clamp(target - previous.depth, -verticalSpeed * dt, verticalSpeed * dt), species.minDepth, species.maxDepth);
    if (Math.abs(food.depth - target) < 1e-7) {
      if (state.phase === 'ascending') { state.phase = 'breathing'; state.remaining = DIVE_RULES.breathingSeconds; state.targetDepth = surface; }
      else if (state.phase === 'descending') { state.phase = 'foraging'; state.remaining = DIVE_RULES.foragingSeconds; state.targetDepth = food.depth; }
    }
    food.pitch = Math.atan2(previous.depth - food.depth, Math.hypot(food.x - previous.x, food.y - previous.y));
  }

  private updateInk(dt: number): void {
    for (let i = this.inkClouds.length - 1; i >= 0; i--) {
      const cloud = this.inkClouds[i];
      cloud.age += dt;
      cloud.radius = inkRadiusAtAge(cloud.age);
      if (cloud.age >= cloud.lifetime - 1e-8) this.inkClouds.splice(i, 1);
    }
    const livingInkSources = new Set(this.foods.filter(food => (food.kind === 'octopus' && (!food.species || food.species === 'reef-octopus')) || isTentacleSquid(food.species)).map(food => food.id));
    for (const [id, next] of this.inkCooldowns) if (!livingInkSources.has(id) || next <= this.time) this.inkCooldowns.delete(id);
  }

  private updateFood(dt: number): void {
    for (const food of [...this.foods]) {
      if (!this.foods.includes(food) || (food.hp ?? 1) <= 0) continue;
      if (food.kind === 'meat') { food.depth = Math.max(SURFACE_DEPTH, depthOf(food) - 8 * dt); continue; }
      this.creatureHealth(food);
      const species = getSpecies(food.species);
      if (species?.locomotion === 'dive-cycle') { this.updateBreather(food, species, dt); continue; }
      if (this.updateFoodHunt(food, dt)) continue;
      if (this.updateTentacleAttack(food, dt)) continue;
      if (this.updateInjuryResponse(food, dt)) continue;
      if (this.updateProactivePredation(food, dt)) continue;
      if (this.updateDeepPredation(food, dt)) continue;
      const behavior = food.behavior ??= { state: 'idle', remaining: 0, targetId: null };
      if (food.kind === 'starfish') {
        if (species?.benthic) food.depth = clamp(seafloorDepth(food.x, food.y) - 8, species.minDepth, species.maxDepth);
        behavior.state = 'idle'; behavior.remaining = 0; behavior.targetId = null;
        continue;
      }
      const previous = { x: food.x, y: food.y, depth: depthOf(food) };
      const previousAngle = food.angle ?? 0;
      const bottomCrawler = food.kind === 'urchin' || food.kind === 'cucumber';
      let speed = bottomCrawler ? 1.5 : food.kind === 'fish' ? 12 : food.kind === 'squid' ? 9 : food.kind === 'jellyfish' ? 3 : food.kind === 'crab' || food.kind === 'octopus' ? 8 : 6;
      if (bottomCrawler) { behavior.state = 'idle'; behavior.remaining = 0; behavior.targetId = null; }
      behavior.remaining = Math.max(0, behavior.remaining - dt);
      if (behavior.remaining <= 0) {
        if (behavior.state === 'warning') { behavior.state = 'attacking'; behavior.remaining = PREY_RULES.attackSeconds; }
        else if (behavior.state === 'attacking' || (behavior.state === 'fleeing' && (food.kind === 'octopus' || species?.locomotion === 'jet' || isTentacleSquid(food.species)))) { behavior.state = 'recovering'; behavior.remaining = PREY_RULES.recoverySeconds; behavior.targetId = null; }
        else { behavior.state = 'idle'; behavior.targetId = null; }
      }
      let closest = 160, nearest: Player | undefined;
      for (const player of this.players.values()) {
        if (!player.alive || player.airborne || player.seagullStruggle || player.netCapture) continue;
        const d = distance(player, food);
        if (d < closest) { closest = d; nearest = player; }
      }
      if (behavior.state === 'idle' || (behavior.state === 'fleeing' && food.kind !== 'octopus' && species?.locomotion !== 'jet' && !isTentacleSquid(food.species))) {
        const counter = nearest && nearest.invulnerable <= 0 && food.size > nearest.size && ((food.kind === 'crab' && (!food.species || food.species === 'rock-crab')) || food.kind === 'pufferfish');
        if (counter && closest < (food.kind === 'crab' ? 75 : 85)) {
          behavior.state = 'warning'; behavior.remaining = PREY_RULES.warningSeconds; behavior.targetId = nearest!.id;
        } else if (nearest && species?.edible !== false && food.kind !== 'crab' && !bottomCrawler && !species?.encounter && !isTentacleSquid(food.species) && !getProactivePredatorProfile(food)) {
          if (food.kind === 'octopus' && (!food.species || food.species === 'reef-octopus')) {
            this.startOctopusEscape(food, nearest);
          } else { behavior.state = 'fleeing'; behavior.remaining = 0.4; behavior.targetId = nearest.id; }
        }
      }
      let vertical = 0;
      if (behavior.state === 'idle' && species && !species.benthic &&
          (food.kind === 'fish' || food.kind === 'shrimp' || food.kind === 'ray' || food.kind === 'pufferfish')) {
        ({ speed, vertical } = ambientSwim(food, species, this.foods, this.time, dt));
        if (species.migrates && this.speciesBand(species)[0] > seafloorDepth(food.x, food.y) - 8) {
          food.angle = 0; speed = Math.max(speed, 28); // Return eastward to deeper water at dawn.
        }
      }
      let target = this.resolveThreat(behavior.targetId, behavior.targetKind ?? 'player');
      if (target && (('alive' in target && !this.freeForNet(target)) || distance(target, food) > 180 + food.size || ((behavior.state === 'warning' || behavior.state === 'attacking') && food.size <= target.size))) target = undefined;
      let movementAngle = (food.angle ?? 0) + (food.kind === 'crab' ? Math.PI / 2 : 0);
      if (behavior.state === 'warning' || behavior.state === 'attacking') {
        if (!target) { behavior.state = 'recovering'; behavior.remaining = PREY_RULES.recoverySeconds; behavior.targetId = null; }
        else {
          movementAngle = Math.atan2(target.y - food.y, target.x - food.x);
          food.angle = movementAngle - (food.kind === 'crab' ? Math.PI / 2 : 0);
          speed = behavior.state === 'warning' ? 0 : food.kind === 'crab' ? 42 : 140;
        }
      } else if (behavior.state === 'fleeing') {
        if (target) movementAngle = Math.atan2(food.y - target.y, food.x - target.x);
        food.angle = movementAngle;
        speed = species?.locomotion === 'jet' || isTentacleSquid(food.species) ? 150 : food.kind === 'octopus' ? (food.species && food.species !== 'reef-octopus' ? 28 : PREY_RULES.octopusJetSpeed) : food.kind === 'fish' ? PREY_RULES.fishFleeSpeed : food.kind === 'shrimp' ? PREY_RULES.shrimpFleeSpeed : 54;
      }
      if (behavior.state === 'fleeing' && (isTentacleSquid(food.species) || food.kind === 'octopus' || species?.locomotion === 'jet')) {
        if (!target) behavior.targetId = null;
        food.angle = previousAngle;
        food.huntState = { phase: 'fleeing', remaining: behavior.remaining, targetId: behavior.targetId, targetKind: behavior.targetId ? behavior.targetKind ?? 'player' : null };
        this.steerCreature(food, movementAngle, speed * getEscapeSizeMultiplier(food), getInjuryResponseProfile(food).turnRate, dt);
        continue;
      }
      food.x += Math.cos(movementAngle) * speed * dt; food.y += Math.sin(movementAngle) * speed * dt;
      const bodyMargin = Math.max(45, food.size);
      if (food.x < bodyMargin || food.x > WORLD.width - bodyMargin) { food.x = clamp(food.x, bodyMargin, WORLD.width - bodyMargin); food.angle = Math.PI - (food.angle ?? 0); }
      if (food.y < Math.max(65, bodyMargin) || food.y > WORLD.height - Math.max(65, bodyMargin)) { food.y = clamp(food.y, Math.max(65, bodyMargin), WORLD.height - Math.max(65, bodyMargin)); food.angle = -(food.angle ?? 0); }
      if (species && (isTentacleSquid(species.id) || species.id === 'whale-shark' || species.id === 'ocean-sunfish' || EXTENDED_BODY_RADIUS[species.id]) && previous.depth > creatureSeafloorLimit(species, food.size, food.x, food.y)) {
        food.x = previous.x; food.y = previous.y; food.angle = (food.angle ?? 0) + Math.PI * 0.7;
      }
      if (species) {
        const floor = creatureSeafloorLimit(species, food.size, food.x, food.y);
        if (floor < species.minDepth || (species.benthic && floor > species.maxDepth)) { food.x = previous.x; food.y = previous.y; food.angle = (food.angle ?? 0) + Math.PI; }
        const maximum = Math.min(species.maxDepth, creatureSeafloorLimit(species, food.size, food.x, food.y));
        if (species.benthic) food.depth = seafloorDepth(food.x, food.y) - 8;
        else if (species.migrates) {
          const band = this.speciesBand(species);
          const targetDepth = clamp((band[0] + band[1]) / 2, species.minDepth, maximum);
          food.depth = clamp(previous.depth + clamp(targetDepth - previous.depth, -dt * 24, dt * 24), species.minDepth, maximum);
        } else food.depth = clamp(previous.depth + vertical * dt, species.minDepth, maximum);
      }
      food.pitch = Math.atan2(previous.depth - depthOf(food), Math.hypot(food.x - previous.x, food.y - previous.y));
      if (behavior.state === 'attacking' && target && distance(food, target) < food.size + target.size + 5) {
        if ('alive' in target) this.damage(target, food.kind === 'crab' ? '被岩礁蟹夾傷' : '被河魨反咬', food, PREY_RULES.damage, 24);
      }
    }
  }

  private damage(player: Player, reason: string, source: Vec, amount = 34, knockback = 70): void {
    if (!player.alive || player.airborne || player.seagullStruggle || player.netCapture || player.invulnerable > 0) return;
    const previous = { x: player.x, y: player.y, depth: depthOf(player) };
    player.hp = Math.max(0, player.hp - amount);
    player.lastHitAt = this.time;
    this.recordBloodScent(player);
    player.invulnerable = amount === PREY_RULES.damage ? 1.1 : 2.2;
    const dx = player.x - source.x, dy = player.y - source.y, dz = depthOf(player) - depthOf(source), d = Math.hypot(dx, dy, dz) || 1;
    player.x = clamp(player.x + dx / d * knockback, player.size, WORLD.width - player.size);
    player.y = clamp(player.y + dy / d * knockback, player.size + 35, WORLD.height - player.size - 25);
    player.depth = this.clampPlayerDepth(player, depthOf(player) + dz / d * knockback, !!player.fishing);
    this.constrainClosingNets(player, previous);
    if (player.hp <= 0) this.kill(player, reason);
  }

  step(delta = 1 / 20): void {
    const dt = clamp(delta, 0, 0.25);
    this.time += dt; this.tick++;
    this.pruneBloodScents();
    this.updateInk(dt);
    this.updateCastaways(dt);
    this.updateBoats(dt);
    for (let i = this.foods.length - 1; i >= 0; i--) if (this.foods[i].kind === 'meat' && (this.foods[i].expiresAt ?? Infinity) <= this.time) this.foods.splice(i, 1);
    this.weather.remaining -= dt;
    if (this.weather.remaining <= 0) {
      this.weatherSequence = (this.weatherSequence + 1) % 3;
      this.weather = this.makeWeather((['clear', 'overcast', 'storm'] as const)[this.weatherSequence]);
    }
    this.event.remaining -= dt;
    if (this.event.remaining <= 0) {
      this.eventSequence = (this.eventSequence + 1) % EVENT_KINDS.length;
      this.event = this.makeEvent(EVENT_KINDS[this.eventSequence]);
    }
    this.updateHazards(dt);
    this.updateFood(dt);
    this.currentField = advanceOceanCurrent(this.currentField, this.event, this.weather, dt);
    for (const player of this.players.values()) {
      if (player.recentMeals?.length) player.recentMeals = player.recentMeals.filter(meal => this.time - meal.at <= 2);
      if (!player.alive) continue;
      player.survived += dt;
      player.depthLimited = false;
      this.updatePoison(player, dt);
      if (!player.alive) continue;
      player.invulnerable = Math.max(0, player.invulnerable - dt);
      this.recordZone(player);
      player.leapCooldown = Math.max(0, (player.leapCooldown ?? 0) - dt);
      const recent = this.inputs.get(player.id);
      const input: InputState = recent && this.time - recent.updated <= 0.6 ? recent : { x: 0, y: 0, dive: 0, boost: false };
      if (player.kaiju) {
        this.faceInput(player, input);
        const moving = Math.hypot(input.x, input.y, input.dive ?? 0) > .01;
        if (player.stamina <= 4) player.boostExhausted = true;
        if (player.boostExhausted && !input.boost && player.stamina >= 20) player.boostExhausted = false;
        player.boosting = moving && input.boost && !player.boostExhausted && player.stamina > 4;
        player.stamina = clamp(player.stamina + (player.boosting ? -25 : 20) * dt, 0, 100);
        this.kaiju.move(player, input, dt);
        this.kaiju.attack(player, input, this.time, this.players, (victim, reason) => this.kill(victim, reason));
        continue;
      }
      if (player.netCapture) { this.updateNetCapture(player, input, dt); continue; }
      if (player.seagullStruggle) { this.updateSeagullStruggle(player, input, dt); continue; }
      if (player.fishing) { this.updateFishing(player, input, dt); continue; }
      if (player.airborne) {
        this.updateAirborne(player, dt);
        if (player.airborne && canHuntBirds(player)) {
          const heading = getAirborneBiteHeading(player.airborne.velocity, input.heading);
          this.faceInput(player, { x: 0, y: 0, boost: false, heading });
          this.biteSeagull(player, input);
        }
        continue;
      }
      const dive = input.dive ?? 0;
      const previous = { x: player.x, y: player.y, depth: depthOf(player) };
      const moving = Math.hypot(input.x, input.y, dive) > 0.01;
      this.faceInput(player, input);
      if (player.stamina <= 4) player.boostExhausted = true;
      if (player.boostExhausted && !input.boost && player.stamina >= 20) player.boostExhausted = false;
      player.boosting = moving && input.boost && player.stamina > 4 && !player.boostExhausted;
      const fish = getPlayableFish(player.species) ?? getPlayableFish(DEFAULT_FISH_ID)!;
      const boostCost = fish.boostCostMultiplier * (player.adaptation === 'efficient-tail' ? ADAPTATION_RULES.boostCostMultiplier : 1);
      player.stamina = clamp(player.stamina + (player.boosting ? -32 * boostCost : 17) * dt, 0, 100);
      if (player.stamina <= 4) player.boostExhausted = true;
      if (player.boostExhausted && !input.boost && player.stamina >= 20) player.boostExhausted = false;
      const normalSwimSpeed = (190 - player.stage * 8) * fish.speedMultiplier;
      const speed = normalSwimSpeed * (player.boosting ? 1.85 : 1);
      const current = getPlayerCurrent(this.currentField, { depth: depthOf(player), normalSwimSpeed, angle: player.angle, moving, boosting: player.boosting, movementStrength: Math.hypot(input.x, input.y, dive) });
      player.x = clamp(player.x + (input.x * speed + current.x) * dt, player.size + 10, WORLD.width - player.size - 10);
      player.y = clamp(player.y + (input.y * speed + current.y) * dt, player.size + 35, WORLD.height - player.size - 25);
      const nextDepth = depthOf(player) + dive * speed * dt;
      if (this.ramBoat(player, previous, { x: player.x, y: player.y, depth: nextDepth }, dt)) continue;
      if (nextDepth < SURFACE_DEPTH && dive < -0.4 && player.boosting && player.stamina >= LEAP_RULES.cost && (player.leapCooldown ?? 0) <= 0 && ![...this.netEnclosures.values()].some(members => members.has(player.id))) {
        this.beginLeap(player, input, speed); continue;
      }
      player.depth = this.clampPlayerDepth(player, nextDepth);
      this.constrainClosingNets(player, previous);
      this.bite(player, input);
      for (let i = this.foods.length - 1; i >= 0; i--) {
        const food = this.foods[i];
        if (food.kind !== 'meat') continue;
        if (distance(player, food) < player.size + food.size + 3 && isFoodInteractionPathClear(player, food)) this.eatMeat(player, food);
      }
    }
    this.kaiju.update(this.players, this.time, dt, (player, reason) => this.kill(player, reason));
    this.updateSeagulls(dt);
    for (const [i, predator] of [...this.predators].entries()) {
      if (!this.predators.includes(predator) || (predator.hp ?? 1) <= 0) continue;
      this.creatureHealth(predator);
      if (this.updateFoodHunt(predator, dt)) { this.stopScentSearch(predator); continue; }
      if (this.updateScentSearch(predator, dt)) continue;
      if (getDeepPredatorProfile(predator)?.attack === 'contact' && depthOf(predator) >= DEEP_PREDATOR_RULES.minimumDepth) {
        if (this.updateInjuryResponse(predator, dt)) {
          const target = predator.behavior?.targetId ? this.players.get(predator.behavior.targetId) : undefined;
          if (predator.behavior?.state === 'attacking' && target && this.canHuntDeep(predator, target) && distance(predator, target) < predator.size * 0.7 + target.size * 0.8) this.damageDeep(predator, target);
        } else if (!this.updateDeepPredation(predator, dt)) this.steerCreature(predator, predator.angle + Math.sin(this.time * 0.3 + i * 2) * dt * 0.42, 12, 2.1, dt);
        continue;
      }
      if (!this.updateInjuryResponse(predator, dt)) {
      const species = getSpecies(predator.species);
      const previousPosition = { x: predator.x, y: predator.y, depth: depthOf(predator) };
      const hunting = getFoodWebProfile(predator);
      let target: Player | null = null, closest = predator.kind === 'shark' ? hunting?.senseRange ?? 380 : 175;
      let threat: Player | null = null, threatDistance = closest;
      for (const player of this.players.values()) {
        if (!player.alive || player.airborne || player.seagullStruggle || player.netCapture) continue;
        if (Math.abs(depthOf(player) - depthOf(predator)) > (predator.kind === 'angler' ? 70 : hunting?.depthRange ?? 160)) continue;
        const d = distance(predator, player);
        if (d > INK_RULES.closeSenseDistance && isSightBlocked(predator, player, this.inkClouds)) continue;
        if (!this.clearCreatureSight(predator, player)) continue;
        if (player.size > predator.size * 1.15) {
          if (d < threatDistance) { threatDistance = d; threat = player; }
        } else if (player.invulnerable <= 2.2 && d < closest) { closest = d; target = player; }
      }
      if (threat) target = threat;
      predator.huntState = target ? { phase: threat ? 'fleeing' : 'chasing', remaining: 0, targetId: target.id, targetKind: 'player' } : null;
      const targetAngle = target ? Math.atan2(target.y - predator.y, target.x - predator.x) + (threat ? Math.PI : 0) : predator.angle + Math.sin(this.time * 0.3 + i * 2) * dt * 0.42;
      const turn = Math.atan2(Math.sin(targetAngle - predator.angle), Math.cos(targetAngle - predator.angle));
      if (predator.kind !== 'shark') predator.angle = threat ? targetAngle : predator.angle + clamp(turn, -dt * 2.1, dt * 2.1);
      const swimming = getInjuryResponseProfile(predator);
      const speed = target ? (predator.kind === 'shark' ? predator.species && predator.species !== 'shark' ? hunting?.chaseSpeed ?? 161 : 161 : 90) : (predator.kind === 'shark' ? swimming.cruiseSpeed : 12);
      const verticalLimit = predator.kind === 'angler' ? 35 : 90;
      const verticalSpeed = target ? clamp((depthOf(target) - depthOf(predator)) * (threat ? -1 : 1), -verticalLimit, verticalLimit) : Math.sin(this.time * 0.25 + i * 1.7) * (predator.kind === 'angler' ? 3 : 14);
      if (predator.kind === 'shark') {
        // Glide while turning away; do not sprint into a threat before the
        // bounded turn has brought the nose around to the escape direction.
        const escapeThrust = threat ? .08 + .92 * Math.max(0, Math.cos(turn)) : 1;
        this.steerCreature(predator, targetAngle, speed * escapeThrust, swimming.turnRate, dt, verticalSpeed);
      } else {
      predator.x += Math.cos(predator.angle) * speed * dt;
      predator.y += Math.sin(predator.angle) * speed * dt;
      predator.depth = depthOf(predator) + verticalSpeed * dt;
      if (predator.x < 90 || predator.x > WORLD.width - 90) { predator.angle = Math.PI - predator.angle; predator.x = clamp(predator.x, 90, WORLD.width - 90); }
      if (predator.y < 150 || predator.y > WORLD.height - 90) { predator.angle = -predator.angle; predator.y = clamp(predator.y, 150, WORLD.height - 90); }
      const minDepth = species?.minDepth ?? SURFACE_DEPTH + 25;
      if (seafloorDepth(predator.x, predator.y) - 10 < minDepth) { predator.x = previousPosition.x; predator.y = previousPosition.y; predator.angle += Math.PI; }
      predator.depth = clamp(depthOf(predator), minDepth, Math.min(species?.maxDepth ?? MAX_DEPTH - 25, seafloorDepth(predator.x, predator.y) - 10));
      }
      }
      for (const player of this.players.values()) if (distance(predator, player) < predator.size * 0.7 + player.size * 0.8) this.damage(player, predator.kind === 'shark' ? '成了鯊魚的午餐' : '被深海鮟鱇魚吃掉了', predator);
    }
    for (let i = 0; i < this.hazards.length; i++) {
      const hazard = this.hazards[i];
      if (hazard.kind === 'net') continue;
      hazard.phase = (this.time * 0.18 + i * 0.6) % (Math.PI * 2);
      if (hazard.state === 'casting' || hazard.state === 'retrieving') continue;
      for (const player of this.players.values()) {
        if (!player.alive || player.airborne || player.seagullStruggle || player.netCapture) continue;
        const hit = !!hazard.bait?.available && distance(player, hazard) < hazard.bait.size + player.size * 0.55 + 3;
        if (hit && isFoodInteractionPathClear(player, hazard)) this.latchHook(player, hazard);
      }
    }
    // Settle after combat and hazards: a fish that died or was captured this tick
    // cannot finish its return journey. Rewards share the meal sequence for retries.
    for (const player of this.players.values()) {
      if (!player.challenges) continue;
      for (const id of advanceRunChallenges(player.challenges, player)) {
        this.awardBonus(player, CHALLENGES.find(challenge => challenge.id === id)!.rewardCoins);
      }
    }
    this.foodClock += dt;
    if (this.foodClock >= 1.8) {
      this.foodClock = 0;
      const desired = Math.min(ECOLOGY_RULES.initialPrey, this.foodCapacity());
      if (this.players.size === 0 && this.foods.length < desired) this.foods.push(this.makeFood());
    }
    this.forageClock += dt;
    if (this.forageClock >= ECOLOGY_RULES.streamSeconds) {
      this.forageClock = 0;
      this.streamEcology();
      const liveIds = new Set([...this.foods, ...this.predators].map(creature => creature.id));
      for (const id of this.entityBirths.keys()) if (!liveIds.has(id)) this.entityBirths.delete(id);
      for (const id of this.jetNextAt.keys()) if (!liveIds.has(id)) this.jetNextAt.delete(id);
      for (const id of this.injuryResponses.keys()) if (!liveIds.has(id)) this.injuryResponses.delete(id);
      for (const id of this.escapeRoutes.keys()) if (!liveIds.has(id)) this.escapeRoutes.delete(id);
      for (const id of this.deepHunts.keys()) if (!liveIds.has(id)) this.deepHunts.delete(id);
      for (const id of this.foodHunts.keys()) if (!liveIds.has(id)) this.foodHunts.delete(id);
      for (const id of this.preyAlerts.keys()) if (!liveIds.has(id)) this.preyAlerts.delete(id);
      for (const id of this.nextForageScan.keys()) if (!liveIds.has(id)) this.nextForageScan.delete(id);
      for (const [id, until] of this.npcSatedUntil) if (!liveIds.has(id) || until <= this.time) this.npcSatedUntil.delete(id);
      for (const id of this.proactiveHunts.keys()) if (!liveIds.has(id)) this.proactiveHunts.delete(id);
      for (const id of this.nextDiveSearch.keys()) if (!liveIds.has(id)) this.nextDiveSearch.delete(id);
    }
  }

  snapshot(): RoomSnapshot {
    return { room: this.room, public: this.publicRoom, tick: this.tick, time: this.time, players: [...this.players.values()], foods: this.foods, predators: this.predators, hazards: this.hazards, event: this.event, seagulls: this.seagulls, inkClouds: this.inkClouds, boats: this.boats, castaways: this.castaways, emergency: this.kaiju.emergency, military: this.kaiju.units, projectiles: this.kaiju.projectiles, kaijuBlasts: this.kaiju.blasts, weather: this.weather, daylight: this.daylight };
  }
}

export function createSimulation(room: string, publicRoom = false, random: () => number = Math.random): OceanSimulation {
  return new OceanSimulation(room, publicRoom, random);
}
