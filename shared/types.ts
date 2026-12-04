import type { RunChallenges } from './challenges';
import type { AdaptationId } from './adaptations';
import type { KaijuState, EmergencyState, MilitaryUnit, MilitaryProjectile, KaijuBlast } from './kaiju';

export const WORLD = { width: 32000, height: 21000 } as const;
export const MAX_PLAYERS = 12;
export const PLAYER_MAX_HP = 100;
export const HAZARD_RETRIEVE_SECONDS = 2.5;
export const FISHING_CAUGHT_ANIMATION_SECONDS = 1.5;
export const SEAGULL_CARRY_ANIMATION_SECONDS = 1.5;
export const NET_CAUGHT_ANIMATION_SECONDS = 1.5;
export const STAGES = [
  { name: '小小魚苗', min: 0, size: 16 },
  { name: '珊瑚旅人', min: 24, size: 21 },
  { name: '任賢齊', min: 75, size: 28 },
  { name: '深海大玩家', min: 180, size: 36 },
  { name: '海洋傳說', min: 400, size: 46 },
] as const;
export const PALETTE = ['#f6bf64', '#8cdbcf', '#b8a3ed', '#f29487', '#9fcaec', '#ccdd85'] as const;
export type Vec = { x: number; y: number; depth?: number };
export type FishingState = {
  hookId: string; anchor: Vec; tension: number; strain: number;
  phase: 'reeling' | 'slack'; phaseRemaining: number; elapsed: number;
};
export type AttackEvent = { id: number; at: number; kind: 'miss' | 'hit' | 'kill' | 'eat'; targetId?: string; targetKind?: 'seagull' | 'castaway' | 'meat' | 'bait'; species?: string; damage?: number; targetHp?: number; targetMaxHp?: number };
export type ProfileView = { id: string; revision: number; coins: number; lifetimeXp: number; unlockedSpecies: string[]; discoveredSpecies?: string[] };
export type Player = Vec & {
  kaiju?: KaijuState;
  id: string; name: string; color: string; angle: number; size: number;
  food: number; stage: number; hp: number; stamina: number;
  alive: boolean; boosting: boolean; invulnerable: number;
  joinedAt: number; survived: number; deathReason: string | null;
  fishing?: FishingState | null;
  fishingResult?: { kind: 'escaped' | 'caught'; at: number } | null;
  pitch?: number;
  airborne?: { velocity: Vec; elapsed: number; threatened: boolean } | null;
  airborneResult?: { kind: 'landed' | 'seagull'; at: number; seagullId?: string } | null;
  leapCooldown?: number;
  seagullStruggle?: { seagullId: string; elapsed: number; remaining: number; progress: number; struggling: boolean; exhausted: boolean } | null;
  seagullEscape?: { at: number; seagullId: string } | null;
  poison?: { remaining: number; damagePerSecond: number } | null;
  depthLimited?: boolean;
  visitedZones?: string[];
  dietSpecies?: string[];
  recentMeals?: MealEvent[];
  lastAttack?: AttackEvent | null;
  lastHitAt?: number;
  bleedingUntil?: number;
  species?: string;
  runCoins?: number;
  challenges?: RunChallenges;
  adaptation?: AdaptationId | null;
  boostExhausted?: boolean;
  netCapture?: { netId: string; elapsed: number } | null;
  netResult?: { kind: 'caught' | 'released'; netId: string; at: number } | null;
};
export type NPCTargetKind = 'player' | 'food' | 'predator';
export type NPCHuntState = { phase: 'warning' | 'chasing' | 'striking' | 'recovering' | 'sated' | 'fleeing' | 'investigating'; remaining: number; targetId: string | null; targetKind: NPCTargetKind | null };
export type FoodBehavior = { state: 'idle' | 'fleeing' | 'warning' | 'attacking' | 'recovering'; remaining: number; targetId: string | null; targetKind?: NPCTargetKind | null };
export type TentacleAttack = {
  phase: 'aiming' | 'extending' | 'retracting' | 'cooldown'; elapsed: number;
  targetId: string; targetKind?: NPCTargetKind; origin: Vec; roots: [Vec, Vec]; target: Vec; hit: boolean;
};
export type Food = Vec & {
  id: string; kind: 'fish' | 'shrimp' | 'starfish' | 'squid' | 'jellyfish' | 'pufferfish' | 'crab' | 'octopus' | 'whale' | 'ray' | 'turtle' | 'urchin' | 'cucumber' | 'meat';
  value: number; size: number; angle?: number; pitch?: number; species?: string; behavior?: FoodBehavior;
  diveState?: { phase: 'descending' | 'foraging' | 'ascending' | 'breathing'; remaining: number; targetDepth: number };
  tentacleAttack?: TentacleAttack;
  huntState?: NPCHuntState | null;
  hp?: number; maxHp?: number; lastHitAt?: number; bleedingUntil?: number;
  sourceId?: string; sourceKind?: Exclude<Food['kind'], 'meat'> | 'shark' | 'angler' | 'seagull' | 'castaway'; toxic?: boolean; expiresAt?: number;
};
export type MealEvent = { id: number; at: number; kind: Food['kind'] | 'bait' | 'seagull' | 'castaway'; species?: string; growth: number; healed: number; toxic: boolean };
export type Predator = Vec & { id: string; angle: number; size: number; kind: 'shark' | 'angler'; species?: string; hp?: number; maxHp?: number; lastHitAt?: number; bleedingUntil?: number; behavior?: FoodBehavior; huntState?: NPCHuntState | null };
export type Seagull = Vec & { id: string; angle: number; state: 'circling' | 'diving' | 'carrying'; targetId: string | null; size?: number; hp?: number; maxHp?: number; lastHitAt?: number };
export type Boat = Vec & {
  id: string; angle: number; kind: 'hook' | 'net'; state: 'floating' | 'rocking' | 'capsizing' | 'capsized'; age: number;
  crewReleased: boolean; rammedBy?: string; rollDirection?: 1 | -1;
};
export type Castaway = Vec & {
  id: string; boatId: string; kind: 'castaway'; species?: undefined; angle: number; phase: 'falling' | 'swimming'; age: number; velocity: Vec;
  size: number; hp: number; maxHp: number; value: number; lastHitAt?: number; expiresAt: number;
};
export type InkCloud = Vec & { id: string; sourceId: string; depth: number; radius: number; age: number; lifetime: number };
export type NetState = {
  phase: 'sinking' | 'closing' | 'hauling'; age: number; targetDepth: number;
  topDepth: number; bottomDepth: number; mouthRadius: number; capturedPlayerIds: string[];
  caughtAt?: number;
};
export type Hazard = Vec & {
  id: string; kind: 'hook' | 'net'; radius: number; phase: number;
  state?: 'casting' | 'active' | 'retrieving'; age?: number;
  castDuration?: number; activeDuration?: number; origin?: Vec;
  hookedPlayerId?: string | null;
  bait?: { size: number; value: number; available: boolean };
  retrieveFrom?: Vec;
  lineBroken?: boolean;
  net?: NetState;
  boatId?: string;
};
export type OceanEvent = { kind: 'calm' | 'current' | 'feeding' | 'fishing'; title: string; description: string; remaining: number; direction: Vec };
export type RoomSnapshot = { room: string; public: boolean; tick: number; time: number; players: Player[]; foods: Food[]; predators: Predator[]; hazards: Hazard[]; event: OceanEvent; seagulls?: Seagull[]; inkClouds?: InkCloud[]; boats?: Boat[]; castaways?: Castaway[]; emergency?: EmergencyState; military?: MilitaryUnit[]; projectiles?: MilitaryProjectile[]; kaijuBlasts?: KaijuBlast[]; weather?: { kind: 'clear' | 'overcast' | 'storm'; remaining: number; intensity: number; direction: Vec }; daylight?: number };
export type InputState = { x: number; y: number; boost: boolean; dive?: number; heading?: Vec; bite?: boolean; biteTargetId?: string; atomicBreath?: boolean };
export type ClientMessage =
  | { type: 'join'; name: string; color: string; mode: 'quick' | 'create' | 'join'; room?: string; profileToken?: string; species?: string }
  | { type: 'input'; input: InputState }
  | { type: 'respawn'; species?: string }
  | { type: 'adapt'; adaptation: AdaptationId; runId: string }
  | { type: 'ping'; at: number };
export type ServerMessage =
  | { type: 'welcome'; id: string; room: string }
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'profile'; profile: ProfileView }
  | { type: 'error'; message: string }
  | { type: 'pong'; at: number };
export function getStage(food: number): number {
  let stage = 0;
  for (let i = 1; i < STAGES.length; i++) if (food >= STAGES[i].min) stage = i;
  return stage;
}
