import { getFoodWebProfile, getEffectiveFoodWebSize } from './food-web';

export type ProactivePredatorProfile = {
  style: 'pursuit' | 'ambush'; senseRange: number; depthRange: number;
  chaseSpeed: number; chaseSeconds: number; strikeRange: number; strikeSpeed: number; strikeSeconds: number;
  warningSeconds: number; recoverySeconds: number; turnRate: number; verticalSpeed: number; damage: number;
};
/** Bounded, dodgeable gameplay attacks; speeds and damage are not biological measurements. */
const PROFILES: Readonly<Record<string, ProactivePredatorProfile>> = {
  swordfish: { style: 'pursuit', senseRange: 380, depthRange: 180, chaseSpeed: 150, chaseSeconds: 3, strikeRange: 190, strikeSpeed: 285, strikeSeconds: 0.8, warningSeconds: 0.8, recoverySeconds: 3, turnRate: 2.2, verticalSpeed: 130, damage: 40 },
  'bluefin-tuna': { style: 'pursuit', senseRange: 340, depthRange: 150, chaseSpeed: 155, chaseSeconds: 3, strikeRange: 170, strikeSpeed: 265, strikeSeconds: 0.75, warningSeconds: 0.7, recoverySeconds: 3, turnRate: 2.8, verticalSpeed: 120, damage: 34 },
  'mahi-mahi': { style: 'pursuit', senseRange: 310, depthRange: 130, chaseSpeed: 150, chaseSeconds: 3, strikeRange: 155, strikeSpeed: 245, strikeSeconds: 0.7, warningSeconds: 0.65, recoverySeconds: 3, turnRate: 3, verticalSpeed: 110, damage: 28 },
  'moray-eel': { style: 'ambush', senseRange: 210, depthRange: 70, chaseSpeed: 90, chaseSeconds: 1.4, strikeRange: 110, strikeSpeed: 175, strikeSeconds: 0.65, warningSeconds: 0.7, recoverySeconds: 3, turnRate: 3, verticalSpeed: 60, damage: 32 },
  'red-lionfish': { style: 'ambush', senseRange: 165, depthRange: 65, chaseSpeed: 55, chaseSeconds: 1.2, strikeRange: 85, strikeSpeed: 120, strikeSeconds: 0.55, warningSeconds: 0.8, recoverySeconds: 4, turnRate: 2.5, verticalSpeed: 40, damage: 22 },
  'leopard-coral-grouper': { style: 'ambush', senseRange: 235, depthRange: 90, chaseSpeed: 110, chaseSeconds: 1.8, strikeRange: 125, strikeSpeed: 205, strikeSeconds: 0.65, warningSeconds: 0.75, recoverySeconds: 3.5, turnRate: 2.5, verticalSpeed: 65, damage: 30 },
  'great-barracuda': { style: 'pursuit', senseRange: 355, depthRange: 150, chaseSpeed: 155, chaseSeconds: 3, strikeRange: 170, strikeSpeed: 280, strikeSeconds: 0.75, warningSeconds: 0.75, recoverySeconds: 3.5, turnRate: 2.2, verticalSpeed: 100, damage: 34 },
  'giant-trevally': { style: 'pursuit', senseRange: 330, depthRange: 145, chaseSpeed: 150, chaseSeconds: 3, strikeRange: 155, strikeSpeed: 255, strikeSeconds: 0.7, warningSeconds: 0.7, recoverySeconds: 3, turnRate: 2.6, verticalSpeed: 95, damage: 32 },
};
export function getProactivePredatorProfile(creature: { species?: string; kind?: string }): ProactivePredatorProfile | undefined {
  return creature.species && Object.hasOwn(PROFILES, creature.species) ? PROFILES[creature.species] : undefined;
}
export function canProactivelyHuntPlayer(hunter: { species?: string; kind?: string; size: number }, player: { size: number }): boolean {
  const profile = getProactivePredatorProfile(hunter), diet = getFoodWebProfile(hunter);
  return !!profile && diet?.diet === 'carnivore' && Number.isFinite(hunter.size) && Number.isFinite(player.size) && player.size > 0
    && player.size <= getEffectiveFoodWebSize(hunter) * diet.maxPreyRatio;
}
