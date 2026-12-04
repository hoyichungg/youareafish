export type ChallengeId = 'first-meals' | 'varied-diet' | 'round-trip';

export type RunChallenges = {
  runId: string;
  safeMeals: number;
  safeSpecies: string[];
  reachedTwilight: boolean;
  completed: ChallengeId[];
  bonusCoins: number;
};

export const CHALLENGES = [
  { id: 'first-meals', title: '先吃飽再出發', description: '這條命吃下 3 餐無毒戰利品；魚餌不計入。', rewardCoins: 6, target: 3 },
  { id: 'varied-diet', title: '海洋美食家', description: '這條命吃下 3 種不同海洋物種的無毒戰利品。', rewardCoins: 10, target: 3 },
  { id: 'round-trip', title: '暮光探險家', description: '先吃下 3 餐無毒戰利品，再潛到 200 m，最後自由游回 60 m 以內；途中被捕須重新深潛。', rewardCoins: 18, target: 3 },
] as const satisfies readonly { id: ChallengeId; title: string; description: string; rewardCoins: number; target: number }[];

export type ChallengeProgress = { current: number; target: number; detail: string };

/** Read-only presentation of the server's per-life progress; it never grants rewards. */
export function challengeProgress(state: Readonly<RunChallenges>, id: ChallengeId): ChallengeProgress {
  if (id === 'first-meals') {
    const current = Math.min(3, state.safeMeals);
    return { current, target: 3, detail: `${current} / 3 餐無毒戰利品` };
  }
  if (id === 'varied-diet') {
    const current = Math.min(3, state.safeSpecies.length);
    return { current, target: 3, detail: `${current} / 3 種不同物種` };
  }
  if (state.completed.includes('round-trip')) return { current: 3, target: 3, detail: '已完成暮光帶往返' };
  if (state.reachedTwilight) return { current: 2, target: 3, detail: '已到暮光帶，游回 60 m 以內' };
  if (state.safeMeals >= 3) return { current: 1, target: 3, detail: '準備好了，往東尋找 200 m 深水' };
  return { current: 0, target: 3, detail: `先吃下 3 餐無毒戰利品（${state.safeMeals} / 3）` };
}
