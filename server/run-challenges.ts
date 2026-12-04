import { CHALLENGES, type ChallengeId, type RunChallenges } from '../shared/challenges.ts';
import { metersToDepth } from '../shared/ecology.ts';
import type { MealEvent, Player } from '../shared/types.ts';

const DEPARTURE_MEALS = 3;
const TWILIGHT_DEPTH = metersToDepth(200);
const RETURN_DEPTH = metersToDepth(60);

export function createRunChallenges(runId: string): RunChallenges {
  return { runId, safeMeals: 0, safeSpecies: [], reachedTwilight: false, completed: [], bonusCoins: 0 };
}

/** Call once when a real, reward-bearing meal is consumed, never by replaying snapshots. */
export function recordChallengeMeal(state: RunChallenges, meal: Readonly<MealEvent>): void {
  if (meal.toxic || meal.kind === 'bait' || !Number.isFinite(meal.growth) || meal.growth <= 0) return;
  state.safeMeals++;
  if (meal.species && !state.safeSpecies.includes(meal.species)) state.safeSpecies.push(meal.species);
}

type ChallengePlayer = Pick<Player, 'alive' | 'depth' | 'fishing' | 'netCapture' | 'seagullStruggle' | 'airborne'>;

/** Returns only newly completed IDs; the simulation pays through its existing reward sequence. */
export function advanceRunChallenges(state: RunChallenges, player: Readonly<ChallengePlayer>): ChallengeId[] {
  if (!player.alive) return [];
  if (player.fishing || player.netCapture || player.seagullStruggle) {
    // Being hauled into shallow water is not a return swim. An unfinished
    // expedition must visit the deep checkpoint again after escaping.
    if (!state.completed.includes('round-trip')) state.reachedTwilight = false;
    return [];
  }
  if (player.airborne) return [];
  const depth = player.depth;
  const validDepth = typeof depth === 'number' && Number.isFinite(depth) && depth >= 0;
  if (validDepth && state.safeMeals >= DEPARTURE_MEALS && depth >= TWILIGHT_DEPTH) state.reachedTwilight = true;
  const newlyCompleted: ChallengeId[] = [];
  for (const challenge of CHALLENGES) {
    if (state.completed.includes(challenge.id)) continue;
    const satisfied = challenge.id === 'first-meals' ? state.safeMeals >= challenge.target
      : challenge.id === 'varied-diet' ? state.safeSpecies.length >= challenge.target
      : state.reachedTwilight && validDepth && depth <= RETURN_DEPTH;
    if (!satisfied) continue;
    state.completed.push(challenge.id);
    state.bonusCoins += challenge.rewardCoins;
    newlyCompleted.push(challenge.id);
  }
  return newlyCompleted;
}
