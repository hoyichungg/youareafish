export type PlayableFish = {
  id: string;
  name: string;
  description: string;
  cost: number;
  speedMultiplier: number;
  attackMultiplier: number;
  boostCostMultiplier: number;
  sizeMultiplier: number;
};

export const DEFAULT_FISH_ID = 'sea-bass';
export const PLAYABLE_FISH: readonly PlayableFish[] = [
  { id: 'sea-bass', name: '海鱸', description: '游速、咬擊與體力均衡，適合熟悉海洋。', cost: 0, speedMultiplier: 1, attackMultiplier: 1, boostCostMultiplier: 1, sizeMultiplier: 1 },
  { id: 'mackerel', name: '鯖魚', description: '游得更快，咬擊較輕，衝刺也更耗體力。', cost: 0, speedMultiplier: 1.12, attackMultiplier: 0.8, boostCostMultiplier: 1.15, sizeMultiplier: 1 },
  { id: 'barracuda', name: '梭魚', description: '快速而有力的追獵者，需要掌握衝刺時機。', cost: 60, speedMultiplier: 1.18, attackMultiplier: 1.25, boostCostMultiplier: 1.35, sizeMultiplier: 1.2 },
  { id: 'reef-shark', name: '黑鰭礁鯊', description: '體型較大、咬擊強勁，游速稍慢。', cost: 180, speedMultiplier: 0.92, attackMultiplier: 1.65, boostCostMultiplier: 1.2, sizeMultiplier: 1.55 },
  { id: 'grouper', name: '巨型石斑魚', description: '厚實有力，游得較慢，衝刺較省體力。', cost: 120, speedMultiplier: 0.82, attackMultiplier: 1.5, boostCostMultiplier: 0.8, sizeMultiplier: 1.4 },
];

export function getPlayableFish(id: string | undefined): PlayableFish | undefined {
  return PLAYABLE_FISH.find(fish => fish.id === id);
}
