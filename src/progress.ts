export interface PersonalBest { food: number; survived: number; runs: number }
const key = 'fish:personal-best:v1';
export function readBest(): PersonalBest {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    return { food: Math.max(0, Number(value.food) || 0), survived: Math.max(0, Number(value.survived) || 0), runs: Math.max(0, Number(value.runs) || 0) };
  } catch { return { food: 0, survived: 0, runs: 0 }; }
}
export function saveRun(food: number, survived: number): PersonalBest {
  const best = readBest();
  best.food = Math.max(best.food, food); best.survived = Math.max(best.survived, survived); best.runs++;
  try { localStorage.setItem(key, JSON.stringify(best)); } catch { /* Private browser: this run remains playable. */ }
  return best;
}
export function saved(key: string, fallback = ''): string {
  try { return localStorage.getItem(`fish:${key}`) ?? fallback; } catch { return fallback; }
}
export function remember(key: string, value: string): void {
  try { localStorage.setItem(`fish:${key}`, value); } catch { /* Storage is optional. */ }
}
