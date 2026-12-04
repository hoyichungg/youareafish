import './nearby-hint.css';
import { nearbyHint } from './nearby-hint';
import type { HuntView } from './hunt-assist';
import { WORLD, type Player, type RoomSnapshot } from '../shared/types';
import { getZone, seafloorDepth, OCEAN_MAX_DEPTH } from '../shared/ecology';
import { expeditionGoal,seafloorNotice } from './exploration-guide';
import { mobileControlInstruction } from './control-instructions';

export const explorationMarkup = `
  <aside id="exploration-card" class="glass" aria-label="海域探索"><div class="exploration-heading"><div><small>正在探索</small><b id="zone-name">近岸淺海</b></div><span id="weather-label">晴天</span></div>
  <svg id="depth-profile" viewBox="0 0 220 72" role="img" aria-label="海床剖面，西側淺棚，東側超深淵海溝"><defs><linearGradient id="ocean-depth-gradient" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#57978b"/><stop offset="1" stop-color="#182138"/></linearGradient></defs><rect width="220" height="72" rx="6" fill="url(#ocean-depth-gradient)"/><path id="seafloor-profile" fill="#8b9a8755" stroke="#b7cbb077" stroke-width="1"/><circle id="depth-position" r="3.5" fill="#e9f3b6" stroke="#183e3d" stroke-width="1.5"/></svg>
  <div class="map-caption"><span>西 · 淺灘</span><span>東 · 超深淵海溝 →</span></div><small id="ocean-position"></small><p id="seafloor-note"></p><div class="expedition-goal"><small>這趟的下一步</small><b id="expedition-title"></b><span id="expedition-detail"></span></div></aside>
  <div id="prey-hint" hidden role="status"><b id="prey-name"></b><span id="prey-advice"></span></div>`;

const el = (id: string) => document.getElementById(id)!;
export class ExplorationHud {
  reset() { el('prey-hint').hidden = true; }
  update(player: Player, state: RoomSnapshot, hunt?: HuntView) {
    const zone=getZone(player.depth ?? 260);
    el('zone-name').textContent=zone.name; el('exploration-card').style.setProperty('--zone-color',zone.color);
    const floor=seafloorNotice(player);
    el('seafloor-note').textContent=floor.text;
    el('seafloor-note').classList.toggle('limited',floor.limited);
    const light=state.daylight ?? 1, weather=state.weather;
    const period=light<.25?'夜間':light<.55?'晨昏':'日間';
    el('weather-label').textContent=weather?.kind==='overcast' && weather.remaining<12?`暴風將至 ${Math.ceil(weather.remaining)}s`: `${weather?.kind==='storm'?'暴風':weather?.kind==='overcast'?'陰天':'晴天'} · ${period}`;
    el('weather-label').classList.toggle('storm',weather?.kind==='storm'||weather?.kind==='overcast'&&weather.remaining<12);
    const path=Array.from({length:65},(_,i)=>`${i?'L':'M'}${i/64*220},${seafloorDepth(i/64*WORLD.width,player.y)/OCEAN_MAX_DEPTH*68+2}`).join(' ');
    el('seafloor-profile').setAttribute('d',`${path} L220,72 L0,72 Z`);
    el('depth-position').setAttribute('cx',String(player.x/WORLD.width*220)); el('depth-position').setAttribute('cy',String(Math.max(3,Math.min(69,(player.depth??260)/OCEAN_MAX_DEPTH*68+2))));
    const longitude=player.x/WORLD.width,latitude=player.y/WORLD.height;
    const region=player.x<1800?'西岸淺灘':player.x<5200?'大陸棚':player.x<12500?'大陸坡':player.x<23500?'深淵平原':'東方海溝';
    el('ocean-position').textContent=`${region} · ${latitude<.33?'北段':latitude>.67?'南段':'中段'} · 東西進度 ${Math.round(longitude*100)}%`;
    const {title,detail}=expeditionGoal(player,state);
    el('expedition-title').textContent=title;
    el('expedition-detail').textContent=`${detail}${(player.depth??260)>=1200?' 近距視野已自動適應；留意發光誘餌。':''}`;
    this.updateNearby(player,state,hunt);
  }
  updateNearby(player:Player,state:RoomSnapshot,hunt?:HuntView): void {
    const hint=nearbyHint(player,state,hunt);
    el('prey-hint').hidden=!hint;
    for(const style of ['toxic','danger','ink','hunting'] as const)el('prey-hint').classList.toggle(style,!!hint?.[style]);
    if(hint) {el('prey-name').textContent=hint.name;el('prey-advice').textContent=mobileControlInstruction(hint.advice);}
  }
}
