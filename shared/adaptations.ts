import type { Player } from './types';

export type AdaptationId = 'efficient-tail' | 'sharp-bite' | 'good-digestion';
export const ADAPTATION_UNLOCK_MEALS = 3;
export const ADAPTATION_RULES = { boostCostMultiplier: 0.75, biteDamageMultiplier: 1.2, mealHealing: 5 } as const;

export const ADAPTATIONS = [
  { id: 'efficient-tail', title: '省力尾鰭', description: '水下自由游動的衝刺體力消耗減少 25%；起跳與被捕掙扎不變。' },
  { id: 'sharp-bite', title: '銳利咬擊', description: '咬擊傷害提高 20%，包含躍水捕鳥；咬擊距離與間隔不變。' },
  { id: 'good-digestion', title: '高效消化', description: '每餐無毒戰利品回血由 2 提高為 5；魚餌不加成，中毒時不回血。' },
] as const satisfies readonly { id: AdaptationId; title: string; description: string }[];

export function getAdaptation(id: unknown): typeof ADAPTATIONS[number] | undefined {
  return ADAPTATIONS.find(adaptation => adaptation.id === id);
}

/** Shared availability for the HUD; the server checks its own player and run. */
export function canChooseAdaptation(player: Player): boolean {
  return player.alive && !player.adaptation && (player.challenges?.safeMeals ?? 0) >= ADAPTATION_UNLOCK_MEALS
    && !player.fishing && !player.netCapture && !player.seagullStruggle && !player.airborne;
}
