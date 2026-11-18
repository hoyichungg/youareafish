import type { Food, TentacleAttack, Vec } from './types';
import { seafloorDepth } from './ecology';

export const SQUID_RULES = { aimingSeconds: 0.75, extendingSeconds: 0.25, retractingSeconds: 0.4, cooldownSeconds: 5, damage: 12, minimumReach: 140, maximumReach: 620, jetSeconds: 1.2, jetCooldown: 8 } as const;
export const isTentacleSquid = (speciesId?: string): boolean => ['giant-squid','glass-squid','deep-squid','reef-squid','humboldt-squid'].includes(speciesId ?? '');
export const getSquidTentacleReach = (food: Pick<Food, 'size'>): number => Math.max(SQUID_RULES.minimumReach, Math.min(SQUID_RULES.maximumReach, food.size * 2.4 + 100));
export const getSquidTentacleRadius = (food: Pick<Food, 'size'>): number => Math.max(2, food.size * 0.03);

/** The two feeding-tentacle roots match the model's local +X head and positive-up pitch. */
export function getSquidTentacleRoots(food: Pick<Food, 'x' | 'y' | 'depth' | 'size' | 'species' | 'angle' | 'pitch'>): [Vec, Vec] {
  const yaw = food.angle ?? 0, pitch = food.pitch ?? 0;
  const x = (food.species === 'giant-squid' ? 0.58 : 0.73) * food.size, up = -0.08 * food.size;
  const forward = x * Math.cos(pitch) - up * Math.sin(pitch), depth = (food.depth ?? 260) - x * Math.sin(pitch) - up * Math.cos(pitch);
  return [-1, 1].map(side => {
    const lateral = side * food.size * 0.14;
    return { x: food.x + forward * Math.cos(yaw) - lateral * Math.sin(yaw), y: food.y + forward * Math.sin(yaw) + lateral * Math.cos(yaw), depth };
  }) as [Vec, Vec];
}

/** Only these club tips deal damage; the flexible shafts are decorative. */
export function getSquidTentaclePose(food: Food, state: TentacleAttack | undefined = food.tentacleAttack): [{ root: Vec; tip: Vec; radius: number }, { root: Vec; tip: Vec; radius: number }] {
  const roots = state?.roots ?? getSquidTentacleRoots(food), radius = getSquidTentacleRadius(food);
  const progress = !state ? 0 : state.phase === 'extending' ? Math.min(1, state.elapsed / SQUID_RULES.extendingSeconds) : state.phase === 'retracting' ? Math.max(0, 1 - state.elapsed / SQUID_RULES.retractingSeconds) : 0;
  const spread = Math.hypot(roots[1].x - roots[0].x, roots[1].y - roots[0].y) || 1;
  return roots.map((root, index) => {
    const side = index === 0 ? -1 : 1, target = state?.target ?? root;
    const x = target.x + (roots[1].x - roots[0].x) / spread * side * radius;
    const y = target.y + (roots[1].y - roots[0].y) / spread * side * radius;
    return { root, tip: { x: root.x + (x - root.x) * progress, y: root.y + (y - root.y) * progress, depth: (root.depth ?? 260) + ((target.depth ?? 260) - (root.depth ?? 260)) * progress }, radius };
  }) as [{ root: Vec; tip: Vec; radius: number }, { root: Vec; tip: Vec; radius: number }];
}

/** The fixed club trajectories cannot pass through a rising seabed. */
export function isSquidTentaclePathClear(food: Food, state: TentacleAttack): boolean {
  const arms = getSquidTentaclePose(food, { ...state, phase: 'extending', elapsed: SQUID_RULES.extendingSeconds });
  return arms.every(({ root, tip, radius }) => {
    const length = Math.hypot(tip.x - root.x, tip.y - root.y, (tip.depth ?? 260) - (root.depth ?? 260));
    const samples = Math.max(1, Math.ceil(length / 20));
    for (let index = 0; index <= samples; index++) {
      const t = index / samples, x = root.x + (tip.x - root.x) * t, y = root.y + (tip.y - root.y) * t;
      const depth = (root.depth ?? 260) + ((tip.depth ?? 260) - (root.depth ?? 260)) * t;
      if (depth + radius >= seafloorDepth(x, y)) return false;
    }
    return true;
  });
}
