import type { Food, Predator } from '../shared/types';
import { getProactivePredatorProfile } from '../shared/proactive-predators';

type Creature = Pick<Food | Predator, 'species' | 'kind' | 'behavior' | 'huntState'>;
export type CreatureAttackPhase = 'idle' | 'chasing' | 'warning' | 'striking' | 'recovering';

/** Hunt phases are more precise than behavior: an approaching hunter is not striking yet. */
export function creatureAttackPhase(creature: Creature): CreatureAttackPhase {
  if (creature.huntState) {
    const phase = creature.huntState.phase;
    return phase === 'fleeing' || phase === 'sated' || phase === 'investigating' ? 'idle' : phase;
  }
  return creature.behavior?.state === 'warning' ? 'warning'
    : creature.behavior?.state === 'attacking' ? 'striking'
      : creature.behavior?.state === 'recovering' ? 'recovering' : 'idle';
}

export function creatureTargetsPlayer(creature: Creature, playerId: string): boolean {
  const target = creature.huntState ?? creature.behavior;
  return target?.targetId === playerId && (target.targetKind ?? 'player') === 'player';
}

/** These cues describe a real selected target, never a species-wide promise to attack. */
export function proactiveAttackAdvice(creature: Creature, playerId: string): string | undefined {
  const profile = getProactivePredatorProfile(creature);
  if (!profile || !creatureTargetsPlayer(creature, playerId)) return;
  const phase = creatureAttackPhase(creature);
  if (profile.style === 'ambush') {
    if (phase === 'chasing') return '正靠近你準備短程撲咬！離開牠的正前方';
    if (phase === 'warning') return '短程撲咬蓄勢！往側面退開';
    if (phase === 'striking') return '正朝你撲咬！側移閃開';
  } else {
    if (phase === 'chasing') return creature.species === 'swordfish'
      ? '正在追你！改變深度，留出側移空間' : '正在追你！轉向、改變深度';
    if (phase === 'warning') return '正對準你蓄勢！往側面離開衝刺路線';
    if (phase === 'striking') return '正朝你直線突進！側移避開魚身';
  }
  return;
}

/** Local jaw movement only; propulsion, bill position and collision remain authoritative. */
export function predatorJawOpening(creature: Creature, snapshotOffset = 0): number {
  const profile = getProactivePredatorProfile(creature);
  if (!profile) return 0;
  const phase = creatureAttackPhase(creature);
  const remaining = Math.max(0, (creature.huntState?.remaining ?? creature.behavior?.remaining ?? 0) - snapshotOffset);
  if (phase === 'warning') return .05 + .2 * Math.min(1, Math.max(0, 1 - remaining / profile.warningSeconds));
  if (phase === 'striking') return .25 + .1 * Math.sin(Math.PI * Math.min(1, remaining / profile.strikeSeconds));
  if (phase === 'recovering') return .25 * Math.max(0, 1 - (profile.recoverySeconds - remaining) / .3);
  return phase === 'chasing' ? .05 : 0;
}
