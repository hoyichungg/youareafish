import type { InkCloud,Vec } from './types';
import { INK_RULES,isSightBlocked } from './visibility';

export type FoodWebEntity = Vec & { id:string;kind:string;species?:string;size:number;hp?:number;toxic?:boolean };
export type FoodWebProfile = {
  diet:'carnivore'|'filter'|'herbivore'|'scavenger'|'passive';
  preySpecies:readonly string[];
  attackMode:'contact'|'tentacles'|'graze';
  senseRange:number;depthRange:number;maxPreyRatio:number;maxPreySize:number;
  satietySeconds:number;chaseSpeed:number;
};
type Identity={kind?:string;species?:string;size?:number};
const profile=(preySpecies:readonly string[],options:Partial<FoodWebProfile>={}):FoodWebProfile=>({
  diet:'carnivore',preySpecies,attackMode:'contact',senseRange:260,depthRange:140,
  maxPreyRatio:.72,maxPreySize:Infinity,satietySeconds:9,chaseSpeed:110,...options,
});
const noLivingPrey=(diet:FoodWebProfile['diet'])=>profile([],{diet,attackMode:'graze',senseRange:0,depthRange:0,chaseSpeed:0});
const fish=['anchovy','sardine','clownfish','blue-tang','butterflyfish','parrotfish','cleaner-wrasse','seahorse','lanternfish','moray-eel','bluefin-tuna','mahi-mahi','swordfish','ocean-sunfish','oarfish','barreleye','viperfish','dragonfish','gulper-eel','fangtooth','tripodfish','hadal-snailfish','yellow-tang','moorish-idol','red-lionfish','clown-triggerfish','leopard-coral-grouper','great-barracuda','giant-trevally','orange-roughy','sablefish','grenadier'];
const squid=['glass-squid','deep-squid','giant-squid','vampire-squid','bigfin-squid','reef-squid','humboldt-squid'];
const crustaceans=['prawn','krill','deep-shrimp','rock-crab','spiny-lobster','giant-isopod','hadal-amphipod','japanese-spider-crab'];
const littleCrustaceans=['prawn','krill','deep-shrimp','hadal-amphipod'];
const smallPlankton=()=>profile(['krill'],{diet:'filter',attackMode:'graze',maxPreyRatio:.55,maxPreySize:10,senseRange:150,depthRange:90,chaseSpeed:35,satietySeconds:5});

/** Conservative, simulatable subsets of real diets; these are game rules, not exhaustive diets. */
const PROFILES:Readonly<Record<string,FoodWebProfile>>={
  anchovy:smallPlankton(),sardine:smallPlankton(),
  prawn:noLivingPrey('scavenger'),'bat-star':noLivingPrey('scavenger'),
  'rock-crab':profile(['prawn'],{attackMode:'graze',senseRange:100,depthRange:35,chaseSpeed:14,maxPreyRatio:.6}),
  'reef-octopus':profile([...littleCrustaceans,'rock-crab','spiny-lobster','anchovy','sardine'],{senseRange:170,depthRange:60,chaseSpeed:70}),
  pufferfish:profile(['prawn','rock-crab','spiny-lobster'],{attackMode:'graze',senseRange:100,depthRange:40,maxPreyRatio:.55,chaseSpeed:24}),
  'moon-jelly':profile(['krill'],{attackMode:'graze',senseRange:65,depthRange:50,chaseSpeed:8,maxPreyRatio:.45,maxPreySize:10}),
  lanternfish:profile(['krill','deep-shrimp'],{senseRange:170,depthRange:100,maxPreyRatio:.6,chaseSpeed:75}),
  krill:noLivingPrey('filter'),
  'glass-squid':profile([...littleCrustaceans,'lanternfish','anchovy','sardine'],{attackMode:'tentacles',senseRange:240,depthRange:140,maxPreyRatio:.75,chaseSpeed:85}),
  'deep-shrimp':noLivingPrey('scavenger'),
  'vampire-squid':noLivingPrey('scavenger'),
  'deep-squid':profile(['krill','deep-shrimp'],{attackMode:'tentacles',senseRange:210,depthRange:140,maxPreyRatio:.65,chaseSpeed:75}),
  'bigfin-squid':noLivingPrey('passive'),
  shark:profile([...fish,...squid,...crustaceans,'reef-octopus','stingray'],{senseRange:360,depthRange:170,maxPreyRatio:.85,chaseSpeed:170,satietySeconds:13}),
  angler:profile([...fish,...littleCrustaceans,'glass-squid','deep-squid'],{senseRange:175,depthRange:85,maxPreyRatio:.85,chaseSpeed:110}),
  clownfish:smallPlankton(),'blue-tang':noLivingPrey('herbivore'),butterflyfish:noLivingPrey('passive'),
  parrotfish:noLivingPrey('herbivore'),'cleaner-wrasse':noLivingPrey('passive'),
  seahorse:profile(['prawn','krill'],{attackMode:'graze',senseRange:90,depthRange:60,maxPreyRatio:.45,maxPreySize:8,chaseSpeed:18}),
  'moray-eel':profile([...fish,'prawn','rock-crab','spiny-lobster','reef-octopus'],{senseRange:230,depthRange:80,maxPreyRatio:.9,chaseSpeed:115}),
  stingray:profile(['prawn','rock-crab','spiny-lobster'],{attackMode:'graze',senseRange:150,depthRange:45,maxPreyRatio:.5,chaseSpeed:45}),
  'green-turtle':noLivingPrey('herbivore'),'spiny-lobster':noLivingPrey('scavenger'),
  'sea-urchin':noLivingPrey('herbivore'),'sea-pig':noLivingPrey('scavenger'),
  'bluefin-tuna':profile([...fish,'glass-squid','deep-squid',...littleCrustaceans],{senseRange:350,depthRange:160,chaseSpeed:210}),
  'mahi-mahi':profile([...fish,'glass-squid',...littleCrustaceans],{senseRange:310,depthRange:130,chaseSpeed:200}),
  swordfish:profile([...fish,...squid],{senseRange:380,depthRange:200,chaseSpeed:210,maxPreyRatio:.85}),
  'ocean-sunfish':profile(['moon-jelly','giant-phantom-jelly'],{attackMode:'graze',senseRange:240,depthRange:120,maxPreyRatio:1,maxPreySize:100,chaseSpeed:65,satietySeconds:12}),
  'manta-ray':profile(['krill'],{diet:'filter',attackMode:'graze',senseRange:320,depthRange:140,maxPreyRatio:.12,maxPreySize:10,chaseSpeed:90,satietySeconds:6}),
  'whale-shark':profile(['krill'],{diet:'filter',attackMode:'graze',senseRange:400,depthRange:180,maxPreyRatio:.1,maxPreySize:10,chaseSpeed:105,satietySeconds:6}),
  'blue-whale':profile(['krill'],{diet:'filter',attackMode:'graze',senseRange:500,depthRange:200,maxPreyRatio:.08,maxPreySize:10,chaseSpeed:90,satietySeconds:7}),
  'sperm-whale':profile([...squid,...fish,'shark','stingray'],{senseRange:650,depthRange:420,maxPreyRatio:.8,chaseSpeed:150,satietySeconds:18}),
  'giant-squid':profile([...fish,...littleCrustaceans,'glass-squid','deep-squid'],{attackMode:'tentacles',senseRange:520,depthRange:360,maxPreyRatio:.85,chaseSpeed:100,satietySeconds:13}),
  oarfish:profile(['krill','deep-shrimp'],{attackMode:'graze',senseRange:160,depthRange:120,maxPreyRatio:.5,chaseSpeed:38}),
  barreleye:profile(['krill'],{attackMode:'graze',senseRange:110,depthRange:100,maxPreyRatio:.55,chaseSpeed:35}),
  viperfish:profile([...fish,...littleCrustaceans],{senseRange:220,depthRange:120,maxPreyRatio:.9,chaseSpeed:150}),
  dragonfish:profile([...fish,...littleCrustaceans],{senseRange:240,depthRange:130,maxPreyRatio:.85,chaseSpeed:145}),
  'gulper-eel':profile([...fish,...littleCrustaceans],{senseRange:260,depthRange:150,maxPreyRatio:1.1,chaseSpeed:130}),
  fangtooth:profile([...fish,...littleCrustaceans],{senseRange:180,depthRange:100,maxPreyRatio:.9,chaseSpeed:135}),
  'giant-phantom-jelly':profile(['lanternfish','krill','deep-shrimp','deep-squid'],{attackMode:'graze',senseRange:110,depthRange:90,maxPreyRatio:.45,chaseSpeed:12}),
  'dumbo-octopus':profile(['deep-shrimp','hadal-amphipod'],{attackMode:'graze',senseRange:140,depthRange:75,maxPreyRatio:.65,chaseSpeed:28}),
  'giant-isopod':noLivingPrey('scavenger'),
  tripodfish:profile(['krill','deep-shrimp','hadal-amphipod'],{attackMode:'graze',senseRange:100,depthRange:45,maxPreyRatio:.55,chaseSpeed:8}),
  'hadal-snailfish':profile(['hadal-amphipod'],{senseRange:160,depthRange:90,maxPreyRatio:.65,chaseSpeed:55}),
  'hadal-amphipod':noLivingPrey('scavenger'),
  'yellow-tang':noLivingPrey('herbivore'),'moorish-idol':noLivingPrey('passive'),
  'red-lionfish':profile([...fish,...littleCrustaceans],{senseRange:170,depthRange:65,maxPreyRatio:.6,chaseSpeed:65}),
  'clown-triggerfish':profile([...littleCrustaceans,'rock-crab','sea-urchin'],{senseRange:130,depthRange:55,maxPreyRatio:.55,chaseSpeed:55}),
  'leopard-coral-grouper':profile([...fish,...squid,...littleCrustaceans],{senseRange:240,depthRange:95,maxPreyRatio:.75,chaseSpeed:135}),
  'great-barracuda':profile(fish,{senseRange:360,depthRange:150,maxPreyRatio:.75,chaseSpeed:225}),
  'giant-trevally':profile([...fish,...squid,...littleCrustaceans],{senseRange:340,depthRange:150,maxPreyRatio:.75,chaseSpeed:215}),
  'blue-shark':profile([...fish,...squid,'reef-octopus'],{senseRange:380,depthRange:220,maxPreyRatio:.85,chaseSpeed:180,satietySeconds:13}),
  'scalloped-hammerhead':profile([...fish,...squid,...crustaceans,'stingray'],{senseRange:350,depthRange:200,maxPreyRatio:.85,chaseSpeed:175,satietySeconds:14}),
  'tiger-shark':profile([...fish,...squid,...crustaceans,'stingray','green-turtle'],{senseRange:340,depthRange:200,maxPreyRatio:.85,chaseSpeed:165,satietySeconds:16}),
  'shortfin-mako':profile([...fish,...squid],{senseRange:420,depthRange:240,maxPreyRatio:.85,chaseSpeed:245,satietySeconds:14}),
  'goblin-shark':profile([...fish,...squid,...crustaceans],{senseRange:230,depthRange:170,maxPreyRatio:.8,chaseSpeed:85,satietySeconds:15}),
  'bluntnose-sixgill-shark':profile([...fish,...squid,...crustaceans,'stingray'],{senseRange:330,depthRange:260,maxPreyRatio:.85,chaseSpeed:125,satietySeconds:17}),
  'reef-squid':profile([...fish,...littleCrustaceans],{attackMode:'tentacles',senseRange:240,depthRange:110,maxPreyRatio:.7,chaseSpeed:105}),
  'humboldt-squid':profile([...fish,...littleCrustaceans,'glass-squid','deep-squid'],{attackMode:'tentacles',senseRange:380,depthRange:250,maxPreyRatio:.8,chaseSpeed:150,satietySeconds:12}),
  'chambered-nautilus':profile(['prawn','krill','deep-shrimp'],{diet:'scavenger',attackMode:'graze',senseRange:90,depthRange:45,maxPreyRatio:.5,chaseSpeed:18}),
  'japanese-spider-crab':noLivingPrey('scavenger'),
  'orange-roughy':profile([...littleCrustaceans,'lanternfish','barreleye'],{senseRange:160,depthRange:100,maxPreyRatio:.6,chaseSpeed:60}),
  sablefish:profile([...fish,...squid,...littleCrustaceans],{senseRange:240,depthRange:160,maxPreyRatio:.7,chaseSpeed:120}),
  grenadier:profile([...littleCrustaceans],{senseRange:150,depthRange:90,maxPreyRatio:.6,chaseSpeed:65}),
};

function speciesId(creature:Identity):string|undefined {
  return creature.species??(creature.kind==='shark'||creature.kind==='angler'?creature.kind:undefined);
}
export function getFoodWebProfile(creature:Identity):FoodWebProfile|undefined {
  const id=speciesId(creature);return id&&Object.hasOwn(PROFILES,id)?PROFILES[id]:undefined;
}

/** Visible size includes long arms/tails. These factors are gameplay body proxies, not mass. */
const EFFECTIVE_SIZE_FACTORS:Readonly<Record<string,number>>={'giant-squid':.25,'bigfin-squid':.22,'giant-phantom-jelly':.5,'oarfish':.35,'gulper-eel':.55,'moray-eel':.65,'humboldt-squid':.65,'grenadier':.65};
export function getEffectiveFoodWebSize(creature:Identity&{size:number}):number {
  const id=speciesId(creature)??'',factor=Object.hasOwn(EFFECTIVE_SIZE_FACTORS,id)?EFFECTIVE_SIZE_FACTORS[id]:1;
  return Number.isFinite(creature.size)?Math.max(0,creature.size)*factor:0;
}

export function canPreyOn(hunter:FoodWebEntity,prey:FoodWebEntity):boolean {
  const profile=getFoodWebProfile(hunter),hunterId=speciesId(hunter),preyId=speciesId(prey);
  if(!profile||!hunterId||!preyId||hunter.id===prey.id||hunterId===preyId||hunter.kind==='meat'||prey.kind==='meat'||prey.toxic||preyId==='pufferfish')return false;
  if((hunter.hp!==undefined&&(!Number.isFinite(hunter.hp)||hunter.hp<=0))||(prey.hp!==undefined&&(!Number.isFinite(prey.hp)||prey.hp<=0)))return false;
  const preySize=getEffectiveFoodWebSize(prey),hunterSize=getEffectiveFoodWebSize(hunter);
  return hunterSize>0&&preySize>0&&profile.preySpecies.includes(preyId)&&preySize<=profile.maxPreySize&&preySize<=hunterSize*profile.maxPreyRatio;
}

/** Server still checks path, collision, damage and who consumes a defeated target. */
export function selectPrey<T extends FoodWebEntity>(hunter:FoodWebEntity,candidates:readonly T[],clouds:readonly InkCloud[]=[]):T|undefined {
  const profile=getFoodWebProfile(hunter);if(!profile)return undefined;
  let nearest:T|undefined,best=Infinity;
  for(const prey of candidates) {
    if(!canPreyOn(hunter,prey))continue;
    const dz=(prey.depth??260)-(hunter.depth??260),distance=Math.hypot(prey.x-hunter.x,prey.y-hunter.y,dz);
    if(!Number.isFinite(distance)||Math.abs(dz)>profile.depthRange||distance>profile.senseRange+getEffectiveFoodWebSize(hunter))continue;
    if(distance>INK_RULES.closeSenseDistance&&isSightBlocked(hunter,prey,clouds))continue;
    const score=distance-getEffectiveFoodWebSize(prey);
    if(score<best||(score===best&&prey.id.localeCompare(nearest?.id??'')<0)){nearest=prey;best=score;}
  }
  return nearest;
}
