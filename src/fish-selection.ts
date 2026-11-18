import './fish-selection.css';
import { PLAYABLE_FISH, getPlayableFish, type PlayableFish } from '../shared/playable-fish';
import { ProfileClient, type ProfileState } from './profile-client';

export const fishSelectionMarkup = `<div class="fish-selection-summary"><button id="choose-fish" type="button" aria-haspopup="dialog"><span><small>這次當一條</small><b id="selected-fish-name">正在讀取…</b></span><span class="select-fish-arrow">選擇魚種 ↗</span></button><span class="coin-balance" title="可用金幣"><i aria-hidden="true">◈</i><b id="landing-coins">—</b></span></div><div id="profile-status" role="status"><span id="profile-status-text">正在讀取你的海洋紀錄…</span><button id="profile-retry" type="button" hidden>重新讀取</button></div>`;
export const fishSelectionDialogMarkup = `<dialog id="fish-selection-dialog" aria-labelledby="fish-selection-title"><button id="fish-selection-close" class="fish-modal-close" aria-label="關閉選魚視窗">×</button><div class="fish-selection-heading"><div><span class="dialog-eyebrow">YOUR NEXT ADVENTURE</span><h2 id="fish-selection-title">下一趟，你想當誰？</h2></div><div class="fish-wallet"><small>可用金幣</small><b>◈ <span id="selection-coins">—</span></b></div></div><p class="fish-selection-intro">每種魚都有自己的身手。用冒險賺到的金幣永久解鎖。</p><div id="selection-status" role="status" aria-live="polite"></div><button id="selection-retry" class="selection-retry" hidden>重新讀取紀錄</button><div id="fish-selection-grid"></div><div class="fish-selection-footer"><div><span id="selection-experience">累積經驗 —</span><small id="selection-storage-note">金幣與解鎖保存在這個海域伺服器。</small></div><button id="selection-confirm" class="primary-button" disabled>使用這條魚</button></div></dialog>`;
type Context = 'home' | 'death';
type Options = {beforeOpen:()=>void;onClose:(context:Context,confirmed:boolean)=>void;onState:(state:ProfileState)=>void;onSelect:(species:string)=>void};
const el=(id:string)=>document.getElementById(id)!;
const percent=(multiplier:number)=>multiplier===1?'標準':`${multiplier>1?'+':''}${Math.round((multiplier-1)*100)}%`;

function illustration(id: string): string {
  const bodies:Record<string,string>={
    'sea-bass':'M29 52 Q43 24 83 31 Q102 34 116 49 L141 30 L134 53 L142 73 L114 60 Q66 87 29 52Z',
    mackerel:'M25 52 Q57 32 106 43 L137 26 L129 52 L140 72 L106 62 Q56 76 25 52Z',
    barracuda:'M17 51 L39 41 Q85 34 119 44 L147 28 L138 52 L149 71 L118 60 Q68 64 35 57Z',
    'reef-shark':'M17 55 Q41 37 66 40 L78 16 L86 39 L118 45 L145 21 L135 52 L145 68 L117 60 L92 60 L86 78 L73 60 Q40 69 17 55Z',
    grouper:'M26 56 Q24 27 62 27 Q102 20 115 46 L140 33 L136 58 L141 76 L112 65 Q62 94 26 56Z',
  };
  return `<svg viewBox="0 0 170 105" aria-hidden="true"><ellipse cx="83" cy="83" rx="49" ry="5" fill="#001e2530"/><path d="${bodies[id]}" fill="currentColor" stroke="#dceac366" stroke-width="1.5"/><path d="M49 59 Q75 70 106 54" fill="none" stroke="#f4eed66b" stroke-width="5" stroke-linecap="round"/><circle cx="40" cy="48" r="4" fill="#d9edcc"/><circle cx="39" cy="48" r="2.2" fill="#173b3e"/>${id==='mackerel'?'<path d="M67 39l5 14m7-14 6 13m6-12 6 12" stroke="#24485388" stroke-width="4"/>':id==='grouper'?'<g fill="#3b514777"><circle cx="68" cy="45" r="4"/><circle cx="87" cy="37" r="3"/><circle cx="87" cy="60" r="4"/><circle cx="59" cy="65" r="3"/></g>':''}</svg>`;
}
function card(fish: PlayableFish): HTMLElement {
  const article=document.createElement('article');article.className=`fish-select-card fish-${fish.id}`;article.dataset.species=fish.id;
  article.innerHTML=`<div class="fish-card-visual">${illustration(fish.id)}<span class="fish-ownership"></span></div><h3>${fish.name}</h3><p>${fish.description}</p><dl><div><dt>游速</dt><dd>${percent(fish.speedMultiplier)}</dd></div><div><dt>咬力</dt><dd>${percent(fish.attackMultiplier)}</dd></div><div><dt>衝刺耗力</dt><dd>${percent(fish.boostCostMultiplier)}</dd></div><div><dt>體型</dt><dd>${percent(fish.sizeMultiplier)}</dd></div></dl><button type="button" class="fish-card-action"></button>`;
  return article;
}
export class FishSelection {
  private client: ProfileClient;
  private unsubscribe: ()=>void = ()=>{};
  private context: Context = 'home';
  private confirmed = false;
  private notice = '';
  private readonly cards = new Map<string,HTMLElement>();
  private readonly dialog = el('fish-selection-dialog') as HTMLDialogElement;
  constructor(client:ProfileClient, private readonly options:Options) {
    this.client=client;
    for(const fish of PLAYABLE_FISH) {
      const node=card(fish);this.cards.set(fish.id,node);el('fish-selection-grid').append(node);
      node.querySelector('button')!.addEventListener('click',()=>{void this.choose(fish.id);});
    }
    el('choose-fish').onclick=()=>this.open('home');
    el('fish-selection-close').onclick=()=>this.dialog.close();
    el('selection-confirm').onclick=()=>{if(!this.ready())return;this.confirmed=true;this.dialog.close();};
    for(const id of ['profile-retry','selection-retry'])el(id).onclick=()=>{this.notice='';void this.client.load();};
    this.dialog.addEventListener('close',()=>{const confirmed=this.confirmed;this.confirmed=false;this.options.onClose(this.context,confirmed);});
    this.bind(client);
  }
  bind(client:ProfileClient): void {this.unsubscribe();this.client=client;this.notice='';this.unsubscribe=client.subscribe(state=>{this.render(state);this.options.onState(state);this.options.onSelect(state.selected);});}
  open(context:Context): void {this.context=context;this.confirmed=false;this.options.beforeOpen();this.render(this.client.getState());if(!this.dialog.open)this.dialog.showModal();}
  private ready(): boolean {const state=this.client.getState();return state.status==='ready'&&!state.busySpecies&&!!state.profile?.unlockedSpecies.includes(state.selected);}
  private async choose(species:string): Promise<void> {
    const client=this.client,state=client.getState();if(state.status!=='ready'||state.busySpecies)return;
    if(state.profile?.unlockedSpecies.includes(species)) {this.notice='';client.select(species);return;}
    this.notice='';
    const success=await client.unlock(species);if(client!==this.client)return;
    if(success) {client.select(species);this.notice=`已永久解鎖${getPlayableFish(species)?.name??'新魚種'}，這次就用牠出發。`;this.render(client.getState());}
  }
  private render(state:Readonly<ProfileState>): void {
    const loaded=state.status==='ready',profile=state.profile,selected=getPlayableFish(state.selected);
    el('selected-fish-name').textContent=loaded?(selected?.name??'請選魚種'):state.status==='error'?'紀錄尚未讀取':'正在讀取…';
    for(const id of ['landing-coins','selection-coins'])el(id).textContent=loaded?String(profile?.coins??0):'—';
    el('profile-status-text').textContent=state.error||(!loaded?'正在讀取你的海洋紀錄…':state.busySpecies?'正在確認永久解鎖…':`累積 ${profile?.lifetimeXp??0} 經驗 · 解鎖魚種不會因死亡消失`);
    el('profile-status').classList.toggle('failed',!!state.error);el('profile-retry').hidden=state.status!=='error';
    el('selection-status').textContent=state.error||this.notice||(!loaded?'正在讀取金幣與魚種…':state.busySpecies?'正在確認解鎖，請稍候。':'兩種魚可直接選用；金幣不夠時，先出海累積。');
    el('selection-status').classList.toggle('failed',!!state.error);el('selection-retry').hidden=state.status!=='error';
    el('selection-experience').textContent=`累積經驗 ${loaded?profile?.lifetimeXp??0:'—'}`;
    el('selection-storage-note').textContent=state.storageWarning?'此瀏覽器無法保存識別，關閉後可能無法取回紀錄。':'金幣與解鎖保存在這個海域伺服器。';
    for(const fish of PLAYABLE_FISH) {
      const node=this.cards.get(fish.id)!,owned=loaded&&!!profile?.unlockedSpecies.includes(fish.id),chosen=owned&&state.selected===fish.id,busy=state.busySpecies===fish.id;
      node.classList.toggle('selected',chosen);node.classList.toggle('locked',loaded&&!owned);
      node.querySelector('.fish-ownership')!.textContent=!loaded?'讀取中':chosen?'✓ 目前所選':owned?fish.cost===0?'免費魚種':'已永久解鎖':`◈ ${fish.cost}`;
      const button=node.querySelector('button')!;
      button.disabled=!loaded||!!state.busySpecies||chosen||(!owned&&(profile?.coins??0)<fish.cost);
      button.textContent=busy?'正在解鎖…':!loaded?'等待讀取':chosen?'已選擇':owned?'選擇這條魚':(profile?.coins??0)<fish.cost?`還差 ${fish.cost-(profile?.coins??0)} 金幣`:`◈ ${fish.cost} 永久解鎖`;
      button.setAttribute('aria-label',`${fish.name}：${button.textContent}`);
    }
    const confirm=el('selection-confirm') as HTMLButtonElement;confirm.disabled=!this.ready();confirm.textContent=this.context==='death'?`以${selected?.name??'這條魚'}重生`:`使用${selected?.name??'這條魚'}`;
  }
}
