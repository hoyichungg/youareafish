import { WORLD } from './types';

// Metres describe ecological bands. Vertical travel is compressed for a playable map.
export const OCEAN_MAX_DEPTH = 9000;
export const NURSERY_BOUNDS = { minX: 350, maxX: 850, minY: 450, maxY: 1650, depth: 260 } as const;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export function depthToMeters(depth: number): number {
  if (depth <= 600) return depth / 10;
  if (depth <= 1200) return 60 + (depth - 600) * 140 / 600;
  return depth - 1000;
}
export function metersToDepth(meters: number): number {
  if (meters <= 60) return meters * 10;
  if (meters <= 200) return 600 + (meters - 60) * 600 / 140;
  return meters + 1000;
}
/** Every fish can explore the whole water column; the local seabed limits actual movement. */
export function getMaxDepth(_stage?: number): number { return OCEAN_MAX_DEPTH; }
export const ZONES = [
  { id: 'coast', name: '近岸淺海', minDepth: 0, maxDepth: 600, color: '#9edcc1', description: '岩礁與海藻間找小蝦，留意魚鉤與有毒河魨。' },
  { id: 'shelf', name: '透光海域', minDepth: 600, maxDepth: 1200, color: '#72c9cf', description: '游向東側陸坡，跟隨魚群尋找通往深海的路。' },
  { id: 'twilight', name: '暮光帶', minDepth: 1200, maxDepth: 2000, color: '#949dde', description: '200–1,000 公尺；尋找發光小魚，別靠近鮟鱇的誘餌。' },
  { id: 'midnight', name: '午夜帶', minDepth: 2000, maxDepth: 5000, color: '#c3ace6', description: '1,000–4,000 公尺；發光魚、長尾吞鰻與巨型幽靈水母的黑暗水域。' },
  { id: 'abyss', name: '深淵帶', minDepth: 5000, maxDepth: 7000, color: '#979ed0', description: '4,000–6,000 公尺；海豬與小飛象章魚活動在深淵平原，大鰭魷魚可能懸在上方。' },
  { id: 'hadal', name: '超深淵海溝', minDepth: 7000, maxDepth: 9000, color: '#8e87b4', description: '6,000–8,000 公尺；海溝獅子魚與鉤蝦適應極端深水，生命仍在黑暗中延續。' },
] as const;
export type ZoneId = typeof ZONES[number]['id'];
export function getZone(depth: number): typeof ZONES[number] { return ZONES.find(zone => depth < zone.maxDepth) ?? ZONES[ZONES.length - 1]; }

/** A continuous shelf, slope, abyssal plain and eastern trench. Coordinates are game units. */
export function seafloorDepth(x: number, y: number): number {
  const px = clamp(x, 0, WORLD.width), py = clamp(y, 0, WORLD.height);
  const smooth = (from: number, to: number, value: number) => { const t = clamp((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };
  const shelf = smooth(1800, 5200, px), slope = smooth(5200, 12500, px);
  const trench = Math.exp(-Math.pow((px - 27200) / 2900, 2) - Math.pow((py - 10800) / 7600, 2)) * 2790;
  const mount = (cx: number, cy: number, width: number, height: number) => height * Math.exp(-Math.pow((px - cx) / width, 2) - Math.pow((py - cy) / (width * 1.4), 2));
  const seamounts = (mount(15100, 5100, 1600, 1450) + mount(19900, 15700, 2000, 1700)) * slope;
  const ripples = Math.sin(px / 165) * 21 + Math.cos(py / 140) * 18 + Math.sin((px + py) / 235) * 14;
  const deepRidges = slope * (Math.sin(px / 710 + py / 1100) * 100 + Math.cos(py / 1300) * 90);
  return clamp(510 + shelf * 690 + slope * 5000 + trench - seamounts + ripples + deepRidges, 440, OCEAN_MAX_DEPTH - 10);
}

/** Conservative fish silhouette, including fins/tail at the current pitch. */
export function seafloorClearance(size: number, pitch = 0): number {
  return Math.max(10, size * (1.95 * Math.abs(Math.sin(pitch)) + 1.05 * Math.abs(Math.cos(pitch))) + 4);
}
export function playerSeafloorLimit(x: number, y: number, size: number, pitch = 0): number {
  let floor = seafloorDepth(x, y);
  const radius = size * 2.2;
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8;
    floor = Math.min(floor, seafloorDepth(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius));
  }
  return Math.max(20, floor - seafloorClearance(size, pitch));
}

export type Species = {
  id: string; name: string; kind: 'fish' | 'shrimp' | 'starfish' | 'squid' | 'jellyfish' | 'pufferfish' | 'crab' | 'octopus' | 'whale' | 'ray' | 'turtle' | 'urchin' | 'cucumber';
  minDepth: number; maxDepth: number; sizeRange: readonly [number, number]; value: number;
  color: string; toxic?: boolean; edible: boolean; benthic?: boolean; schooling?: boolean; migrates?: boolean;
  dayDepth?: readonly [number, number]; nightDepth?: readonly [number, number]; predator?: 'shark' | 'angler';
  rarity?: 'rare'; encounter?: 'giant-squid' | 'sperm-whale' | 'blue-whale' | 'giant-jelly' | 'bigfin-squid';
  locomotion?: 'cruise' | 'jet' | 'dive-cycle'; healthMultiplier?: number;
  fact: string; habitat: string; source: string;
};
type SpeciesDefinition = Omit<Species, 'minDepth' | 'maxDepth' | 'dayDepth' | 'nightDepth'> & {
  meters: readonly [number, number]; dayMeters?: readonly [number, number]; nightMeters?: readonly [number, number];
};
const species = ({ meters, dayMeters, nightMeters, ...definition }: SpeciesDefinition): Species => ({
  ...definition, minDepth: metersToDepth(meters[0]), maxDepth: metersToDepth(meters[1]),
  ...(dayMeters ? { dayDepth: dayMeters.map(metersToDepth) as [number, number] } : {}),
  ...(nightMeters ? { nightDepth: nightMeters.map(metersToDepth) as [number, number] } : {}),
});
const coastalSource = 'https://www.montereybayaquarium.org/animals-the-ocean/ecosystems/coastal-waters';
// These are selected in-game habitats, not exhaustive species range claims.
export const SPECIES: readonly Species[] = [
  species({ id:'anchovy', name:'鯷魚', kind:'fish', meters:[3,90], sizeRange:[8,17], value:3, color:'#a8d8d5', edible:true, schooling:true, habitat:'沿岸與透光海域', fact:'鯷魚常聚成魚群，成群移動能干擾捕食者鎖定目標。', source:coastalSource }),
  species({ id:'sardine', name:'沙丁魚', kind:'fish', meters:[8,180], sizeRange:[17,30], value:5, color:'#7eacdd', edible:true, schooling:true, habitat:'透光海域', fact:'沙丁魚是沿岸食物網的重要成員，也是大型海洋動物的食物。', source:coastalSource }),
  species({ id:'prawn', name:'沿岸小蝦', kind:'shrimp', meters:[5,60], sizeRange:[5,12], value:2, color:'#eaa69a', edible:true, habitat:'近岸岩礁', fact:'這裡以沿岸小型甲殼類作為新生小魚的可食獵物。', source:'https://www.montereybayaquarium.org/visit/exhibits/monterey-bay-habitats' }),
  species({ id:'bat-star', name:'蝙蝠海星', kind:'starfish', meters:[8,60], sizeRange:[11,24], value:4, color:'#e8b781', edible:true, benthic:true, habitat:'淺海岩礁與海藻林底部', fact:'蝙蝠海星在海底緩慢移動，取食小動物，也會拾食死亡生物。', source:'https://www.montereybayaquarium.org/globalassets/mba/pdf/education/activities/critter-cards/aquarium-crittercards-kelp-forest.pdf' }),
  species({ id:'rock-crab', name:'岩礁蟹', kind:'crab', meters:[10,90], sizeRange:[11,26], value:4, color:'#bf7455', edible:true, benthic:true, habitat:'岩石、礫石與海藻床', fact:'以岩礁蟹類群的棲地作為設計參考；螃蟹能側向移動，受到近距離威脅時會舉鉗防禦。', source:'https://wildlife.ca.gov/Conservation/Marine/Life-History-Invertebrates' }),
  species({ id:'reef-octopus', name:'礁區章魚', kind:'octopus', meters:[10,200], sizeRange:[18,36], value:7, color:'#b57b84', edible:true, benthic:true, habitat:'淺海岩礁底部的小型或幼年個體', fact:'章魚具有八條腕、沒有骨骼，能排出水流快速移動；本作以礁區小型或幼年個體呈現。', source:'https://www.montereybayaquarium.org/visit/exhibits/giant-pacific-octopus' }),
  species({ id:'pufferfish', name:'黑斑河魨', kind:'pufferfish', meters:[5,50], sizeRange:[12,23], value:2, color:'#dfbe61', edible:true, toxic:true, habitat:'淺海岩礁', fact:'黑斑河魨具有毒性，遇到威脅時會膨脹身體。遊戲中吃下後會持續中毒。', source:'https://oceantoday.noaa.gov/weirdanimals_blackspottedpufferfish/' }),
  species({ id:'moon-jelly', name:'海月水母', kind:'jellyfish', meters:[2,100], sizeRange:[22,38], value:0, color:'#c2d4e9', edible:false, habitat:'近岸與透光海域', fact:'海月水母是水母類，透明傘狀身體在水中脈動前進。', source:'https://www.montereybayaquarium.org/visit/exhibits/open-sea/' }),
  species({ id:'lanternfish', name:'燈籠魚', kind:'fish', meters:[20,1000], dayMeters:[700,1000], nightMeters:[20,120], sizeRange:[12,25], value:6, color:'#92b8d8', edible:true, schooling:true, migrates:true, habitat:'暮光帶；夜間上浮', fact:'身體帶有發光器；許多燈籠魚白天在深處，晚上遷移到較淺水層覓食。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/northern-lampfish' }),
  species({ id:'krill', name:'磷蝦', kind:'shrimp', meters:[10,600], dayMeters:[200,500], nightMeters:[10,80], sizeRange:[5,10], value:2, color:'#ed9d9f', edible:true, schooling:true, migrates:true, habitat:'中層水域；夜間上浮', fact:'磷蝦參與晝夜垂直遷移，夜間上浮覓食。', source:'https://annualreport.mbari.org/2019/story/while-you-were-sleeping' }),
  species({ id:'glass-squid', name:'玻璃魷魚', kind:'squid', meters:[220,950], sizeRange:[20,35], value:8, color:'#adc7de', edible:true, habitat:'暮光帶中層水域', fact:'透明身體能減少在開放水域被發現的機會；玻璃魷魚是一個包含多種動物的科。', source:'https://www.mbari.org/animal/glass-squid/' }),
  species({ id:'deep-shrimp', name:'中層深海蝦', kind:'shrimp', meters:[700,1000], sizeRange:[8,18], value:5, color:'#d18fbd', edible:true, habitat:'700–1,000 公尺中層水域', fact:'身體下方的發光器可匹配上方微光，降低從下方觀察時的輪廓。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/midwater-shrimp' }),
  species({ id:'vampire-squid', name:'吸血烏賊', kind:'squid', meters:[600,900], sizeRange:[32,42], value:0, color:'#a85e77', edible:false, habitat:'暮光帶低氧水域', fact:'名字雖然嚇人，主要拾食海洋雪，不是追獵魚的怪獸。', source:'https://www.mbari.org/animal/vampire-squid/' }),
  species({ id:'deep-squid', name:'深海小魷魚', kind:'squid', meters:[1000,1900], sizeRange:[19,32], value:10, color:'#d58b90', edible:true, habitat:'午夜帶中層水域', fact:'Bathyteuthis 類群可生活在600–2,000公尺深處，以磷蝦為食。', source:'https://www.mbari.org/animal/deep-sea-squid/' }),
  species({ id:'bigfin-squid', name:'大鰭魷魚', kind:'squid', meters:[1600,6500], sizeRange:[100,160], value:24, rarity:'rare', encounter:'bigfin-squid', locomotion:'cruise', healthMultiplier:2, color:'#b4a3ce', edible:false, habitat:'深海裂谷上方', fact:'大鰭魷魚的觸腕細長；已有超過6,000公尺深處的觀測紀錄。本作可在深海裂谷遇見。', source:'https://www.mbari.org/animal/bigfin-squid/' }),
  species({ id:'shark', name:'沿岸鯊魚', kind:'fish', meters:[8,180], sizeRange:[58,66], value:0, color:'#537c8d', edible:false, predator:'shark', habitat:'沿岸與透光海域', fact:'沿岸水域為多種鯊魚提供獵食棲地；本作以巡游捕食者呈現。', source:coastalSource }),
  species({ id:'angler', name:'深海鮟鱇', kind:'fish', meters:[350,1800], sizeRange:[37,47], value:0, color:'#75638a', edible:false, predator:'angler', habitat:'暮光帶與午夜帶', fact:'深海鮟鱇利用發光誘餌吸引獵物，主要採伏擊，並不是高速追逐型捕食者。', source:'https://www.mbari.org/animal/deep-sea-anglerfish/' }),
  // Selected habitats in a composite game ocean; visual sizes and nutrition are gameplay values.
  species({ id:'clownfish', name:'小丑魚', kind:'fish', meters:[3,30], sizeRange:[9,15], value:3, color:'#f19c50', edible:true, habitat:'淺海珊瑚礁', fact:'小丑魚類與海葵共生；本作以橘白相間的小型礁魚呈現。', source:'https://www.aquariumofpacific.org/onlinelearningcenter/category/tropical_pacific_gallery' }),
  species({ id:'blue-tang', name:'藍倒吊', kind:'fish', meters:[3,40], sizeRange:[16,25], value:4, color:'#508ce0', edible:true, schooling:true, habitat:'珊瑚礁上方', fact:'刺尾魚類具有側扁身體及尾柄附近的硬棘。', source:'https://www.rwsentosa.com/-/media/project/non-gaming/rwsentosa/attractions/sea-aquarium/educator-resources/pdf/primary/sea-aquarium--introduction-to-classification-resource-guide.pdf' }),
  species({ id:'butterflyfish', name:'蝴蝶魚', kind:'fish', meters:[3,45], sizeRange:[13,22], value:4, color:'#efd06c', edible:true, habitat:'珊瑚礁', fact:'側扁身形與細吻讓蝴蝶魚能在礁區活動。', source:'https://www.aquariumofpacific.org/downloads/CURRENTS_SPRING_2020.pdf' }),
  species({ id:'parrotfish', name:'鸚哥魚', kind:'fish', meters:[3,50], sizeRange:[24,39], value:6, color:'#60c5af', edible:true, habitat:'淺海珊瑚礁', fact:'鸚哥魚具有喙狀齒板，能刮食礁面上的食物。', source:'https://www.aquariumofpacific.org/downloads/CURRENTS_SPRING_2020.pdf' }),
  species({ id:'cleaner-wrasse', name:'清潔隆頭魚', kind:'fish', meters:[3,40], sizeRange:[8,15], value:3, color:'#83c4e7', edible:true, habitat:'礁區清潔站', fact:'清潔隆頭魚類以取食其他魚身上的外寄生生物聞名；本作只簡化呈現礁區活動。', source:'https://www.waikikiaquarium.org/wp-content/uploads/2021/06/Cleaner-Wrasse-Activities.pdf' }),
  species({ id:'seahorse', name:'海馬', kind:'fish', meters:[4,50], sizeRange:[10,18], value:3, color:'#d9ad77', edible:true, habitat:'淺海海草與岩礁附近', fact:'海馬是魚類，具有直立的身體與可捲曲的尾部。', source:'https://www.aquariumofpacific.org/onlinelearningcenter/category/tropical_pacific_gallery' }),
  species({ id:'moray-eel', name:'海鱔', kind:'fish', meters:[8,90], sizeRange:[32,52], value:9, color:'#8e9e69', edible:true, habitat:'淺海岩礁附近', fact:'海鱔身體修長，缺乏胸鰭；齒列適合抓住獵物。', source:'https://www.floridamuseum.ufl.edu/discover-fish/fish/faq/' }),
  species({ id:'stingray', name:'魟魚', kind:'ray', meters:[15,200], sizeRange:[34,58], value:10, color:'#a2967b', edible:true, benthic:true, habitat:'沿岸沙底', fact:'扁平身體適合靠近海床活動，細長尾部與身體輪廓不同於鯊魚。', source:'https://www.rwsentosa.com/-/media/project/non-gaming/rwsentosa/attractions/sea-aquarium/educator-resources/pdf/primary/sea-aquarium--introduction-to-classification-resource-guide.pdf' }),
  species({ id:'green-turtle', name:'綠蠵龜', kind:'turtle', meters:[0,150], sizeRange:[45,65], value:12, color:'#769b73', edible:false, locomotion:'dive-cycle', healthMultiplier:3, habitat:'沿岸與上層海洋，定期浮面', fact:'海龜是爬蟲類，必須回到海面呼吸。', source:'https://www.fisheries.noaa.gov/species/green-turtle' }),
  species({ id:'spiny-lobster', name:'刺龍蝦', kind:'crab', meters:[10,90], sizeRange:[16,29], value:6, color:'#b78568', edible:true, benthic:true, habitat:'岩礁底部', fact:'刺龍蝦具有長觸角與分節腹部，不具有美洲螯龍蝦那樣的大螯。', source:'https://sanctuaries.noaa.gov/pgallery/pgchannel/living/living_17.html' }),
  species({ id:'sea-urchin', name:'紫海膽', kind:'urchin', meters:[5,60], sizeRange:[9,17], value:4, color:'#a38bc1', edible:true, benthic:true, habitat:'沿岸岩礁與海藻林', fact:'紫海膽以棘及管足活動，生活在海底。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/purple-sea-urchin' }),
  species({ id:'sea-pig', name:'海豬', kind:'cucumber', meters:[1000,6000], sizeRange:[10,18], value:8, color:'#d4a0b2', edible:true, benthic:true, habitat:'深海軟泥底', fact:'海豬是海參類，以長管足在海底移動，取食沉降的有機物。', source:'https://www.mbari.org/animal/sea-pig/' }),
  species({ id:'bluefin-tuna', name:'太平洋黑鮪', kind:'fish', meters:[20,500], sizeRange:[42,68], value:12, color:'#6a9caf', edible:true, schooling:true, locomotion:'cruise', healthMultiplier:1.5, habitat:'開放水域', fact:'紡錘形身體與新月形尾鰭適合長距離游動。', source:'https://www.montereybayaquarium.org/about-us/stories/pacific-bluefin-tuna-are-on-a-path-to-recovery' }),
  species({ id:'mahi-mahi', name:'鬼頭刀', kind:'fish', meters:[5,100], sizeRange:[32,50], value:9, color:'#8dc98a', edible:true, locomotion:'cruise', habitat:'開放海洋上層', fact:'鬼頭刀常在上層水域覓食，成魚具有明顯的頭部輪廓與長背鰭。', source:'https://www.fisheries.noaa.gov/species/atlantic-mahi-mahi/resources' }),
  species({ id:'swordfish', name:'劍旗魚', kind:'fish', meters:[40,700], sizeRange:[50,76], value:14, color:'#6d9cb4', edible:true, locomotion:'cruise', healthMultiplier:1.5, habitat:'開放海洋與暮光帶', fact:'劍狀吻部與強健的尾鰭是牠的辨識特徵；本作不以長吻擴大接觸傷害。', source:'https://www.st.nmfs.noaa.gov/Assets/Nemo/documents/lessons/Lesson_19/FishWatch.pdf' }),
  species({ id:'ocean-sunfish', name:'翻車魚', kind:'fish', meters:[10,500], sizeRange:[55,85], value:14, color:'#aab7b0', edible:true, locomotion:'cruise', healthMultiplier:2, habitat:'開放海洋', fact:'圓扁身體、截短尾端及高背鰭與臀鰭，構成翻車魚獨特輪廓。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/ocean-sunfish' }),
  species({ id:'manta-ray', name:'大洋蝠鱝', kind:'ray', meters:[5,450], sizeRange:[95,140], value:20, color:'#6c858f', edible:false, locomotion:'cruise', healthMultiplier:2, habitat:'開放海域與海山周圍', fact:'大洋蝠鱝以寬大胸鰭游動，主要攝食浮游生物。', source:'https://www.fisheries.noaa.gov/species/giant-manta-ray' }),
  species({ id:'whale-shark', name:'鯨鯊', kind:'fish', meters:[10,300], sizeRange:[170,230], value:32, color:'#7b9ba6', edible:false, rarity:'rare', locomotion:'cruise', healthMultiplier:3, habitat:'開放海洋上層', fact:'鯨鯊是魚類，不是鯨類；斑點、寬口與垂直尾鰭有別於鯨魚。', source:'https://www.floridamuseum.ufl.edu/discover-fish/fish/faq/' }),
  species({ id:'blue-whale', name:'藍鯨', kind:'whale', meters:[0,250], sizeRange:[320,400], value:50, color:'#7899a7', edible:false, rarity:'rare', encounter:'blue-whale', locomotion:'dive-cycle', healthMultiplier:5, habitat:'開放海洋上層，定期浮面', fact:'藍鯨主要攝食磷蝦；本作呈現巡游、下潛與浮面呼吸。', source:'https://www.fisheries.noaa.gov/species/blue-whale' }),
  species({ id:'sperm-whale', name:'抹香鯨', kind:'whale', meters:[0,1400], sizeRange:[230,300], value:45, color:'#8a929c', edible:false, rarity:'rare', encounter:'sperm-whale', locomotion:'dive-cycle', healthMultiplier:4, habitat:'深海覓食與海面呼吸之間往返', fact:'抹香鯨有巨大方頭，會深潛覓食魷魚等動物，再回海面呼吸。', source:'https://www.fisheries.noaa.gov/species/sperm-whale' }),
  species({ id:'giant-squid', name:'大王魷魚', kind:'squid', meters:[500,1000], sizeRange:[150,220], value:32, color:'#b67e80', edible:true, rarity:'rare', encounter:'giant-squid', locomotion:'jet', healthMultiplier:2.5, habitat:'暮光帶中下層', fact:'大王魷魚具有八條腕與兩條更長的攝食觸腕；長觸腕不等於整段都是軀幹。', source:'https://ocean.si.edu/ocean-life/invertebrates/giant-squid' }),
  species({ id:'oarfish', name:'皇帶魚', kind:'fish', meters:[100,1000], sizeRange:[85,125], value:18, color:'#c5c9d0', edible:true, locomotion:'cruise', habitat:'開放海洋中上層', fact:'銀色帶狀身體與紅色長背鰭；牠能靠背鰭波動游動，也曾被觀察到直立。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/oarfish/' }),
  species({ id:'barreleye', name:'管眼魚', kind:'fish', meters:[460,800], sizeRange:[12,20], value:7, color:'#93b7ae', edible:true, habitat:'暮光帶中層', fact:'Macropinna 的透明頭罩內具有管狀眼，能觀察上方。', source:'https://www.mbari.org/animal/barreleye-fish/' }),
  species({ id:'viperfish', name:'太平洋蝰魚', kind:'fish', meters:[200,1500], sizeRange:[22,36], value:9, color:'#6b91a6', edible:true, habitat:'暮光帶至午夜帶', fact:'蝰魚有長獠牙與發光器，外觀兇猛但體型不是深海巨獸。', source:'https://www.mbari.org/animal/pacific-viperfish/' }),
  species({ id:'dragonfish', name:'深海龍魚', kind:'fish', meters:[400,4500], sizeRange:[24,42], value:11, color:'#675c82', edible:true, habitat:'中深層開放水域', fact:'多種深海龍魚具有暗色身體與發光誘餌，採取近距離伏擊。', source:'https://www.mbari.org/animal/dragonfish/' }),
  species({ id:'gulper-eel', name:'長尾吞鰻', kind:'fish', meters:[500,2000], sizeRange:[45,72], value:13, color:'#7d7094', edible:true, habitat:'暮光帶與午夜帶', fact:'大口與細長尾部形成特殊輪廓；Saccopharynx 是深海中層魚。', source:'https://www.mbari.org/animal/whiptail-gulper-eel/' }),
  species({ id:'fangtooth', name:'尖牙魚', kind:'fish', meters:[500,2100], sizeRange:[15,25], value:9, color:'#8f817c', edible:true, habitat:'暮光帶與午夜帶', fact:'尖牙魚體型小，卻有寬口和相對突出的牙齒。', source:'https://www.mbari.org/animal/fangtooth/' }),
  species({ id:'giant-phantom-jelly', name:'巨型幽靈水母', kind:'jellyfish', meters:[900,6500], sizeRange:[160,220], value:24, color:'#9a667d', edible:false, rarity:'rare', encounter:'giant-jelly', locomotion:'cruise', healthMultiplier:2, habitat:'午夜帶與更深水域', fact:'具有大型傘部與四條長帶狀口腕；本作以緩慢漂游呈現。', source:'https://www.mbari.org/animal/giant-phantom-jelly/' }),
  species({ id:'dumbo-octopus', name:'小飛象章魚', kind:'octopus', meters:[1000,6000], sizeRange:[23,40], value:12, color:'#d3a8c2', edible:true, habitat:'深海底部附近與水中', fact:'Grimpoteuthis 的耳狀鰭能拍動前進，沒有墨囊，不會噴墨。', source:'https://www.nhm.ac.uk/discover/what-is-a-dumbo-octopus.html' }),
  species({ id:'giant-isopod', name:'巨型等足蟲', kind:'crab', meters:[170,2100], sizeRange:[20,32], value:10, color:'#b49da9', edible:true, benthic:true, habitat:'陸坡與深海海床', fact:'具有分節甲殼與多對步足，是海底食腐甲殼類。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/giant-isopod' }),
  species({ id:'tripodfish', name:'三腳架魚', kind:'fish', meters:[1000,4000], sizeRange:[20,32], value:10, color:'#bcb1a3', edible:true, benthic:true, habitat:'深海海床', fact:'細長腹鰭與尾鰭構成支撐，讓牠能停在海床上方。', source:'https://australian.museum/learn/animals/fishes/spiderfish-bathypterois-sp/' }),
  species({ id:'hadal-snailfish', name:'海溝獅子魚', kind:'fish', meters:[6500,8000], sizeRange:[18,32], value:12, color:'#d3bcc5', edible:true, habitat:'超深淵海溝水層', fact:'特定獅子魚類適應海溝環境；本作只選用海溝類型，並非所有獅子魚都能下潛到此。', source:'https://oceanexplorer.noaa.gov/ocean-fact/what-is-the-deepest-living-fish/' }),
  species({ id:'hadal-amphipod', name:'海溝鉤蝦', kind:'shrimp', meters:[6800,8000], sizeRange:[7,14], value:6, color:'#d9b7ba', edible:true, benthic:true, habitat:'超深淵海溝底部', fact:'以 Hirondellea gigas 的深海紀錄為參考；小型甲殼類也能生活在極深海床。', source:'https://www.jamstec.go.jp/j/about/press_release/archive/2012/20120816.pdf' }),
  species({ id:'yellow-tang', name:'黃三角倒吊', kind:'fish', meters:[5,45], sizeRange:[18,28], value:5, color:'#f8da38', edible:true, habitat:'淺海珊瑚礁', fact:'鮮黃色側扁身體與尾柄硬棘容易辨識，主要取食藻類。', source:'https://www.georgiaaquarium.org/animal/yellow-tang/' }),
  species({ id:'moorish-idol', name:'角鐮魚', kind:'fish', meters:[3,120], sizeRange:[18,30], value:5, color:'#f3e4b2', edible:true, habitat:'珊瑚礁與礁坡', fact:'黑白黃相間的側扁身體帶有細長背鰭；本作不將礁區取食者設定為追魚的獵手。', source:'https://www.georgiaaquarium.org/wp-content/uploads/2018/10/Grade-3-5-Teacher-Guide.pdf' }),
  species({ id:'red-lionfish', name:'獅子魚', kind:'fish', meters:[5,90], sizeRange:[24,36], value:7, color:'#b86e5c', edible:true, habitat:'淺海岩礁與珊瑚礁', fact:'展開的胸鰭與長棘包圍紅白條紋身體，會伏擊小魚及甲殼類；毒棘不等於魚肉有毒。', source:'https://myfwc.com/wildlifehabitats/profiles/saltwater/lionfish/' }),
  species({ id:'clown-triggerfish', name:'花斑擬鱗魨', kind:'fish', meters:[5,75], sizeRange:[24,38], value:7, color:'#434552', edible:true, habitat:'礁坡與岩礁', fact:'腹部大白斑與黃色嘴部容易辨識，以堅硬牙齒取食底棲無脊椎動物。', source:'https://www.torontozoo.com/animals/Clown%20triggerfish' }),
  species({ id:'leopard-coral-grouper', name:'豹紋石斑魚', kind:'fish', meters:[10,100], sizeRange:[35,60], value:10, color:'#cf7754', edible:true, habitat:'珊瑚礁與礁坡', fact:'橘紅色身體散布藍色小斑點，大口適合近距離抓住魚類獵物。', source:'https://www.fao.org/4/i0254e/i0254e.pdf' }),
  species({ id:'great-barracuda', name:'大梭魚', kind:'fish', meters:[5,100], sizeRange:[44,72], value:12, color:'#91a9ad', edible:true, locomotion:'cruise', healthMultiplier:1.3, habitat:'礁區外緣與上層開放水域', fact:'細長銀色身體、突出的下顎與獠牙適合突然加速捕食魚類。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/great-barracuda/' }),
  species({ id:'giant-trevally', name:'浪人鰺', kind:'fish', meters:[5,150], sizeRange:[42,70], value:12, color:'#8fa2a5', edible:true, locomotion:'cruise', healthMultiplier:1.3, habitat:'礁區與開放海域交界', fact:'厚實身體、陡峭前額與鐮形胸鰭，是會追逐魚類的礁區掠食者。', source:'https://marinewaters.fish.wa.gov.au/resource/fun-fact-sheet-giant-trevally/' }),
  species({ id:'blue-shark', name:'大青鯊', kind:'fish', meters:[20,350], sizeRange:[60,85], value:0, color:'#527dba', edible:false, predator:'shark', habitat:'開放海洋上層與暮光帶', fact:'身形修長、胸鰭很長，會捕食小型魚類與魷魚。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/blue-shark/' }),
  species({ id:'scalloped-hammerhead', name:'紅肉丫髻鮫', kind:'fish', meters:[20,300], sizeRange:[65,92], value:0, color:'#8b9f9f', edible:false, predator:'shark', habitat:'大陸棚與外海礁坡', fact:'寬闊的頭部形成錘形輪廓，會取食魚、魟與頭足類。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/scalloped-hammerhead/' }),
  species({ id:'tiger-shark', name:'虎鯊', kind:'fish', meters:[10,300], sizeRange:[75,105], value:0, color:'#8a9b94', edible:false, predator:'shark', healthMultiplier:1.4, habitat:'沿岸至開放海洋上層', fact:'寬鈍吻部與身側條紋容易辨識；常緩速巡游，近距離才突然加速。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/tiger-shark/' }),
  species({ id:'shortfin-mako', name:'尖吻鯖鯊', kind:'fish', meters:[20,500], sizeRange:[65,88], value:0, color:'#547991', edible:false, predator:'shark', habitat:'開放海洋上層與暮光帶', fact:'尖吻、流線身體與新月形尾鰭適合快速追逐魚和魷魚。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/shortfin-mako/' }),
  species({ id:'goblin-shark', name:'哥布林鯊', kind:'fish', meters:[300,1300], sizeRange:[65,90], value:0, color:'#b68e9c', edible:false, predator:'shark', habitat:'陸坡深水', fact:'扁長吻部、粉灰色皮膚與突出的顎部形成獨特輪廓，是緩慢的深水捕食者。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/goblin-shark/' }),
  species({ id:'bluntnose-sixgill-shark', name:'六鰓鯊', kind:'fish', meters:[200,2000], sizeRange:[85,120], value:0, color:'#747e83', edible:false, predator:'shark', healthMultiplier:1.5, habitat:'陸坡與深水', fact:'具有六對鰓裂，單一背鰭靠近尾部；會捕食多種魚與頭足類。', source:'https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/bluntnose-sixgill-shark/' }),
  species({ id:'reef-squid', name:'萊氏擬烏賊', kind:'squid', meters:[5,100], sizeRange:[24,42], value:8, color:'#c9a77c', edible:true, locomotion:'jet', habitat:'淺海礁區與沿岸水域', fact:'外套膜兩側的長鰭呈橢圓輪廓，具有八條腕與兩條攝食觸腕，會捕捉魚蝦。', source:'https://www.montereybayaquarium.org/about-us/stories/raising-cephalopods' }),
  species({ id:'humboldt-squid', name:'美洲大赤魷', kind:'squid', meters:[200,1000], sizeRange:[55,90], value:17, color:'#c36d66', edible:true, locomotion:'jet', healthMultiplier:1.5, habitat:'暮光帶開放水域', fact:'強健的魷魚會主動追捕魚蝦，也可能成為深潛抹香鯨的獵物。', source:'https://www.mbari.org/news/anthology-of-deep-sea-squids/' }),
  species({ id:'chambered-nautilus', name:'鸚鵡螺', kind:'squid', meters:[90,450], sizeRange:[22,34], value:7, color:'#e8d9b4', edible:true, locomotion:'cruise', habitat:'陡峭礁坡', fact:'現生有殼頭足類，白褐相間的外殼與多條短觸手有別於魷魚；本作不讓牠伸出兩條長觸腕或噴墨。', source:'https://www.aquariumofpacific.org/onlinelearningcenter/species/chambered_nautilus/' }),
  species({ id:'japanese-spider-crab', name:'日本蜘蛛蟹', kind:'crab', meters:[100,500], sizeRange:[30,50], value:10, color:'#d5845b', edible:true, benthic:true, habitat:'陸坡海床', fact:'細長的八條步足與兩隻螯圍繞小型甲殼，會拾食海底殘骸與無脊椎動物。', source:'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/japanese-spider-crab' }),
  species({ id:'orange-roughy', name:'胸棘鯛', kind:'fish', meters:[700,1400], sizeRange:[24,38], value:9, color:'#df8058', edible:true, habitat:'深海陸坡與海山周圍', fact:'橘紅色身體與大眼睛容易辨識，會攝食深水甲殼類與小魚。', source:'https://www.afma.gov.au/species/orange-roughy' }),
  species({ id:'sablefish', name:'裸蓋魚', kind:'fish', meters:[200,1800], sizeRange:[32,52], value:11, color:'#687780', edible:true, habitat:'大陸棚外緣與陸坡深水', fact:'俗稱黑鱈，具有深色身體與兩個分開的背鰭，會捕食魚、魷魚和甲殼類。', source:'https://www.fisheries.noaa.gov/species/sablefish' }),
  species({ id:'grenadier', name:'鼠尾鱈', kind:'fish', meters:[1000,4000], sizeRange:[28,46], value:10, color:'#9e9393', edible:true, habitat:'深海海床附近', fact:'大頭、大眼與逐漸收細的長尾形成特殊輪廓；本作以小型甲殼類呈現部分食性。', source:'https://www.fao.org/4/x2401e/x2401e43.pdf' }),
];
const speciesById = new Map(SPECIES.map(entry => [entry.id, entry]));
export function getSpecies(id?: string): Species | undefined { return id ? speciesById.get(id) : undefined; }
