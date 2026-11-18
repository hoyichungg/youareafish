import { SPECIES, ZONES, depthToMeters, getSpecies, type Species } from './ecology';
import { canPreyOn, getFoodWebProfile } from './food-web';
import { getInjuryResponseProfile } from './injury-response';
import { getProactivePredatorProfile } from './proactive-predators';
import { getDeepPredatorProfile } from './deep-predators';
import { isTentacleSquid } from './squid';
import { getBioluminescenceProfile } from './bioluminescence';

export type CatalogEntry = {
  species: Species;
  category: string;
  categoryLabel: string;
  depthMeters: readonly [number, number];
  zoneIds: readonly string[];
  dietLabel: string;
  preyNames: readonly string[];
  reaction: string;
  traits: readonly { id: string; label: string }[];
  advice: string[];
};
export type CatalogFilters = { query?: string; category?: string; zone?: string; trait?: string };

export const CATALOG_CATEGORIES: readonly { id: string; label: string }[] = [
  { id: 'fish', label: '硬骨魚' }, { id: 'sharks', label: '鯊魚' }, { id: 'rays', label: '魟與鱝' },
  { id: 'whales', label: '鯨類' }, { id: 'cephalopods', label: '頭足類' }, { id: 'crustaceans', label: '甲殼類' },
  { id: 'echinoderms', label: '棘皮動物' }, { id: 'jellies', label: '水母' }, { id: 'turtles', label: '海龜' },
];
export const CATALOG_TRAITS: readonly { id: string; label: string }[] = [
  { id: 'active-hunter', label: '會主動獵玩家' }, { id: 'npc-hunter', label: '會捕食其他生物' },
  { id: 'filter-feeder', label: '濾食' }, { id: 'defensive', label: '受擊反擊' },
  { id: 'ink', label: '墨霧逃生' }, { id: 'tentacles', label: '觸腕攻擊' },
  { id: 'bioluminescent', label: '發光器' }, { id: 'toxic-meat', label: '肉有毒' },
  { id: 'benthic', label: '底棲' }, { id: 'migration', label: '晝夜遷移' },
  { id: 'breathes-air', label: '浮面呼吸' }, { id: 'rare', label: '稀有' }, { id: 'schooling', label: '群游' },
];

function categoryOf(species: Species): string {
  if (species.predator === 'shark' || species.id === 'whale-shark') return 'sharks';
  switch (species.kind) {
    case 'whale': return 'whales';
    case 'ray': return 'rays';
    case 'squid': case 'octopus': return 'cephalopods';
    case 'shrimp': case 'crab': return 'crustaceans';
    case 'starfish': case 'urchin': case 'cucumber': return 'echinoderms';
    case 'jellyfish': return 'jellies';
    case 'turtle': return 'turtles';
    default: return 'fish';
  }
}

function livePrey(species: Species): Species[] {
  const profile = getFoodWebProfile({ species: species.id });
  const hunter = { id: 'catalog-hunter', species: species.id, kind: species.predator ?? species.kind, size: species.sizeRange[1], x: 0, y: 0 };
  return (profile?.preySpecies ?? []).flatMap(id => {
    const prey = getSpecies(id);
    if (!prey || prey.maxDepth < species.minDepth || prey.minDepth > species.maxDepth) return [];
    return canPreyOn(hunter, { id: 'catalog-prey', species: prey.id, kind: prey.predator ?? prey.kind, size: prey.sizeRange[0], toxic: prey.toxic, x: 0, y: 0 }) ? [prey] : [];
  });
}

function reactionFor(species: Species): string {
  if (species.id === 'sperm-whale') {
    return '本作受威脅反應：受較小威脅時可能轉身撞擊反擊；重傷時會向深處撤離，需要呼吸時優先上浮。';
  }
  const profile = getInjuryResponseProfile({ species: species.id, kind: species.predator ?? species.kind });
  if (isTentacleSquid(species.id)) return '本作受威脅反應：受擊時會收回攻勢，噴墨並短暫噴射逃離，之後放慢恢復。';
  if (species.id === 'reef-octopus') return '本作受威脅反應：受到近距離威脅或受擊時，噴墨並短暫噴射逃離，之後放慢恢復。';
  if (species.id === 'dumbo-octopus') return '本作受威脅反應：拍動耳狀鰭避離，不會噴墨。';
  if (species.id === 'chambered-nautilus') return '本作受威脅反應：緩慢撤離；不會噴墨，也沒有兩條長觸腕攻擊。';
  if (species.id === 'vampire-squid') return '本作受威脅反應：撤離並亮起腕尖，不會噴出黑墨。';
  if (profile.mode === 'defend') return '本作受威脅反應：受擊後蓄勢近身反擊，隨後放慢恢復。';
  if (species.kind === 'starfish' || species.kind === 'urchin' || species.kind === 'cucumber') return '本作受威脅反應：沿海床緩慢避離。';
  if (species.kind === 'jellyfish') return '本作受威脅反應：受擊後慢速避離，稍後恢復原本活動。';
  if (species.id === 'whale-shark') return '本作受威脅反應：受到驚擾時轉向加速避離，短暫爆發後恢復巡游。';
  if (species.id === 'ocean-sunfish') return '本作受威脅反應：受擊後加速避離，之後放慢恢復；本作加速幅度較鯨鯊溫和。';
  if (species.locomotion === 'dive-cycle') return '本作受威脅反應：受擊後轉向加速避離，同時保留原本下潛與浮面呼吸的節律。';
  return '本作受威脅反應：受擊後轉向加速避離，之後放慢恢復。';
}

const DIET_LABELS = {
  carnivore: '本作食物鏈：肉食', filter: '本作食物鏈：濾食', herbivore: '本作食物鏈：草食',
  scavenger: '本作食物鏈：拾食／食腐', passive: '本作食物鏈：未模擬主動捕食',
} as const;

function entryFor(species: Species): CatalogEntry {
  const identity = { species: species.id, kind: species.predator ?? species.kind };
  const diet = getFoodWebProfile(identity), response = getInjuryResponseProfile(identity);
  const proactive = getProactivePredatorProfile(identity), deep = getDeepPredatorProfile(identity);
  const light = getBioluminescenceProfile(identity), tentacles = isTentacleSquid(species.id);
  const prey = livePrey(species), ink = tentacles || species.id === 'reef-octopus';
  const active = !!proactive || !!deep || tentacles || species.predator === 'shark';
  const category = categoryOf(species);
  const flags: Record<string, boolean> = {
    'active-hunter': active, 'npc-hunter': prey.length > 0, 'filter-feeder': diet?.diet === 'filter',
    defensive: response.mode === 'defend' || species.id === 'sperm-whale', ink, tentacles,
    bioluminescent: !!light, 'toxic-meat': species.toxic === true, benthic: species.benthic === true,
    migration: species.migrates === true, 'breathes-air': species.locomotion === 'dive-cycle',
    rare: species.rarity === 'rare', schooling: species.schooling === true,
  };
  const advice = ['任何體型都能用 F 咬擊；擊敗後靠近或再按 F 吃下肉塊。'];
  if (species.toxic) advice.push('肉也帶毒，吃下後會持續中毒；別因獵物已倒下就放心吃。');
  if (proactive) advice.push(proactive.style === 'ambush' ? '別貼近牠的正前方；看到蓄勢時側移，避開近身伏擊。' : '留意蓄勢動作，向側面游開以避開突進。');
  if (species.predator === 'shark') advice.push('近身接觸很危險；重傷流血時先拉開距離，附近鯊魚可能循味靠近。');
  if (deep) advice.push('若牠比你強壯許多，一次命中就可能致命。');
  if (tentacles) advice.push('看到觸腕收攏準備伸擊時，向側面游離原位。');
  if (ink) advice.push('可借墨霧甩開遠處追蹤，別在霧中貼身逗留。');
  if (light) advice.push(light.threatenedOnly ? '只在受威脅時留意腕尖的光，牠並不是在噴墨。' : species.predator === 'angler' ? '別把頭前的發光誘餌當成安全食物。' : '可觀察局部發光器；墨霧與海床仍會遮住牠。');
  if (species.locomotion === 'dive-cycle') advice.push('牠會回海面呼吸，遇見時可以觀察完整的下潛與浮面旅程。');
  return {
    species, category, categoryLabel: CATALOG_CATEGORIES.find(entry => entry.id === category)!.label,
    depthMeters: [depthToMeters(species.minDepth), depthToMeters(species.maxDepth)],
    // Zones follow getZone's inclusive lower/exclusive upper edge; a habitat may span many zones.
    zoneIds: ZONES.filter(zone => species.maxDepth >= zone.minDepth && species.minDepth < zone.maxDepth).map(zone => zone.id),
    dietLabel: DIET_LABELS[diet?.diet ?? 'passive'] + (prey.length ? '' : '（未設定活體獵物）'), preyNames: [...new Set(prey.map(entry => entry.name))],
    reaction: reactionFor(species), traits: CATALOG_TRAITS.filter(trait => flags[trait.id]), advice,
  };
}

/** A public reference derived from the shipped game rules; no discoveries, unlocks or profile writes. */
export const CATALOG_ENTRIES: readonly CatalogEntry[] = SPECIES.map(entryFor);

const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
export function filterCatalog(entries: readonly CatalogEntry[], filters: CatalogFilters = {}): CatalogEntry[] {
  const terms = normalize(filters.query ?? '').split(' ').filter(Boolean);
  return entries.filter(entry => {
    if (filters.category && entry.category !== filters.category) return false;
    if (filters.zone && !entry.zoneIds.includes(filters.zone)) return false;
    if (filters.trait && !entry.traits.some(trait => trait.id === filters.trait)) return false;
    const haystack = normalize([entry.species.name, entry.species.id, entry.species.habitat, entry.species.fact, entry.categoryLabel, entry.dietLabel, ...entry.traits.map(trait => trait.label)].join(' '));
    return terms.every(term => haystack.includes(term));
  });
}
