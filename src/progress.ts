import { singlePlayer } from './game-mode';

export interface PersonalBest { food: number; survived: number; runs: number }
export function runHistory(solo: boolean) {
  // Keep the existing online best when upgrading from a multiplayer-only build.
  const key = solo ? 'fish:solo:v1:best' : 'fish:personal-best:v1';
  function readBest(): PersonalBest {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '{}');
      const safe = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0;
      return { food: safe(value.food), survived: safe(value.survived), runs: safe(value.runs) };
    } catch { return { food: 0, survived: 0, runs: 0 }; }
  }

  function saveRun(food: number, survived: number): PersonalBest {
    const best = readBest();
    best.food = Math.max(best.food, food);
    best.survived = Math.max(best.survived, survived);
    best.runs++;
    try { localStorage.setItem(key, JSON.stringify(best)); } catch { /* Storage is optional. */ }
    return best;
  }

  return { readBest, saveRun };
}

export const { readBest, saveRun } = runHistory(singlePlayer);

export function saved(key: string, fallback = ''): string {
  try { return localStorage.getItem(`fish:${key}`) ?? fallback; } catch { return fallback; }
}
export function remember(key: string, value: string): void {
  try { localStorage.setItem(`fish:${key}`, value); } catch { /* Storage is optional. */ }
}
