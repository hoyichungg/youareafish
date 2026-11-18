import './marine-catalog.css';
import type { Species } from '../shared/ecology';
import { CATALOG_ENTRIES, type CatalogEntry } from '../shared/marine-catalog';
import { discoveredCatalogEntry, projectCatalogDiscovery, type CatalogDiscoveryCard, type CatalogDiscoveryState } from './catalog-discovery';
import { CatalogThumbnails } from './catalog-thumbnails';
export type { CatalogDiscoveryState } from './catalog-discovery';

export const marineCatalogMarkup=`<dialog id="catalog-dialog" aria-labelledby="catalog-title">
  <header class="catalog-header"><h2 id="catalog-title">海洋圖鑑</h2><p id="catalog-discovery-count" aria-live="polite">已發現 <b>—</b><span> / ${CATALOG_ENTRIES.length}</span></p><button id="catalog-close" type="button" aria-label="關閉海洋圖鑑">×</button></header>
  <p id="catalog-live-notice" hidden>海洋仍在運行，請留意周遭。</p>
  <div id="catalog-list-view">
    <div class="catalog-list-controls">
      <label class="catalog-search-field" for="catalog-search"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6" stroke="currentColor" stroke-width="1.5"/><path d="m15 15 5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input id="catalog-search" type="search" aria-label="搜尋已發現的物種" placeholder="搜尋已發現的物種" autocomplete="off" spellcheck="false" maxlength="100" autofocus></label>
      <button id="catalog-thumbnail-retry" type="button" hidden>重試縮圖</button>
    </div>
    <div id="catalog-status" role="status"><p id="catalog-status-text"></p><button id="catalog-retry" type="button" hidden>重新讀取</button></div>
    <ul id="catalog-results" aria-label="海洋物種"></ul>
    <div id="catalog-empty" hidden><span aria-hidden="true">≈</span><b id="catalog-empty-title">還沒有符合的物種</b><p id="catalog-empty-description">搜尋只顯示已發現的生命。</p><button id="catalog-clear" type="button">顯示全部</button></div>
  </div>
  <section id="catalog-detail-view" aria-label="物種詳情" hidden>
    <button id="catalog-back" type="button">← 返回列表</button>
    <div id="catalog-species-header"></div>
    <div class="catalog-preview-frame"><div id="catalog-preview" role="group" aria-label="物種模型"></div><p class="catalog-model-note">遊戲模型 · 依視窗調整大小</p></div>
    <div id="catalog-species-details"></div>
  </section>
</dialog>`;

type CatalogOptions={beforeOpen:()=>void;isPlaying:()=>boolean;onSelect:(species:Species)=>void;onClose:()=>void;onHidePreview?:()=>void;onRetry?:()=>void};
const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const number=(index:number)=>String(index+1).padStart(2,'0');
const meters=(value:number)=>Math.round(value).toLocaleString('zh-TW');
const range=(entry:CatalogEntry)=>`${meters(entry.depthMeters[0])}–${meters(entry.depthMeters[1])} m`;

export class MarineCatalog {
  private readonly dialog:HTMLDialogElement;
  private readonly search:HTMLInputElement;
  private readonly results:HTMLUListElement;
  private readonly controller=new AbortController();
  private readonly thumbnails=new CatalogThumbnails();
  private readonly thumbnailObserver:IntersectionObserver;
  private thumbnailGeneration=0;
  private discovery:CatalogDiscoveryState={status:'loading',discoveredSpecies:[]};
  private selectedId:string|undefined;
  private lastCardIndex:number|undefined;
  private opener:HTMLElement|null=null;
  private notifiedOpen=false;
  private destroyed=false;

  constructor(private readonly options:CatalogOptions) {
    this.dialog=document.getElementById('catalog-dialog') as HTMLDialogElement;
    if(!this.dialog)throw new Error('海洋圖鑑容器尚未建立');
    this.search=this.element<HTMLInputElement>('catalog-search');this.results=this.element<HTMLUListElement>('catalog-results');
    this.thumbnailObserver=new IntersectionObserver(entries=>{
      if(!this.canLoadThumbnails())return;
      for(const entry of entries) {
        if(!entry.isIntersecting)continue;
        const card=entry.target as HTMLButtonElement;
        this.thumbnailObserver.unobserve(card);
        if(card.dataset.thumbnail!=='idle')continue;
        const species=CATALOG_ENTRIES[Number(card.dataset.catalogIndex)]?.species;
        if(species&&discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,species.id))void this.loadThumbnail(card,species,this.thumbnailGeneration);
      }
    },{root:this.results,rootMargin:'80px',threshold:0});
    const listener={signal:this.controller.signal};
    this.search.addEventListener('input',()=>this.renderList(),listener);
    this.element('catalog-thumbnail-retry').addEventListener('click',()=>this.retryThumbnails(),listener);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.pauseThumbnails();else this.observeThumbnails();},listener);
    this.element('catalog-clear').addEventListener('click',()=>{this.search.value='';this.renderList();this.search.focus();},listener);
    this.element('catalog-retry').addEventListener('click',()=>{if(this.discovery.status==='error'){this.setDiscoveryState({status:'loading',discoveredSpecies:[]});this.options.onRetry?.();}},listener);
    this.element('catalog-close').addEventListener('click',()=>this.close(),listener);
    this.element('catalog-back').addEventListener('click',()=>this.showList(true),listener);
    this.dialog.addEventListener('close',()=>this.didClose(),listener);
    this.dialog.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.isComposing)return;
      event.preventDefault();event.stopPropagation();this.close();
    },listener);
    this.results.addEventListener('click',event=>{
      const button=(event.target as Element).closest<HTMLButtonElement>('button[data-catalog-index]');
      if(!button)return;
      const index=Number(button.dataset.catalogIndex),id=CATALOG_ENTRIES[index]?.species.id;
      const entry=discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,id);
      if(entry){this.lastCardIndex=index;this.showDetail(entry,true);}
    },listener);
    this.renderList();
  }

  setDiscoveryState(state:CatalogDiscoveryState):void {
    if(this.destroyed)return;
    const known=new Set(state.discoveredSpecies),ids=state.status==='ready'?CATALOG_ENTRIES.filter(entry=>known.has(entry.species.id)).map(entry=>entry.species.id):[];
    if(state.status===this.discovery.status&&ids.join(',')===this.discovery.discoveredSpecies.join(','))return;
    this.discovery={status:state.status,discoveredSpecies:ids,...(state.error?{error:state.error}:{})};
    if(state.status!=='ready'){this.search.value='';this.lastCardIndex=undefined;}
    const entry=discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,this.selectedId);
    if(!entry){this.showList();return;}
    this.renderList();this.renderDetail(entry);
  }

  open(speciesId?:string):void {
    if(this.destroyed)return;
    if(!this.dialog.open){this.opener=document.activeElement instanceof HTMLElement?document.activeElement:null;this.options.beforeOpen();}
    this.element('catalog-live-notice').hidden=!this.options.isPlaying();
    const entry=discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,speciesId);
    if(entry){this.selectedId=entry.species.id;this.renderList();this.renderDetail(entry);}else this.showList();
    if(!this.dialog.open){this.dialog.showModal();this.notifiedOpen=true;}
    if(entry)this.options.onSelect(entry.species);else this.observeThumbnails();
  }

  close():void {if(this.dialog.open){this.clearDetail();this.dialog.close();}}
  destroy():void {
    if(this.destroyed)return;this.destroyed=true;this.clearDetail();
    if(this.dialog.open)this.dialog.close();this.didClose();this.thumbnails.destroy();this.controller.abort();
  }

  private element<T extends HTMLElement=HTMLElement>(id:string):T{return this.dialog.querySelector<T>(`#${id}`)!;}
  private didClose():void {
    if(this.dialog.open||!this.notifiedOpen)return;
    this.clearDetail();this.notifiedOpen=false;this.options.onClose();
    if(!this.options.isPlaying()&&this.opener?.isConnected)this.opener.focus({preventScroll:true});this.opener=null;
  }
  private clearDetail():void {
    this.pauseThumbnails();
    this.selectedId=undefined;
    this.element('catalog-species-header').replaceChildren();this.element('catalog-species-details').replaceChildren();
    this.element('catalog-preview').setAttribute('aria-label','物種模型');
    this.element('catalog-detail-view').hidden=true;this.options.onHidePreview?.();
  }
  private showList(focus=false):void {
    this.clearDetail();this.renderList();
    if(focus){const button=this.lastCardIndex===undefined?null:this.results.querySelector<HTMLButtonElement>(`button[data-catalog-index="${this.lastCardIndex}"]`);(button??this.search).focus({preventScroll:true});}
  }
  private renderList():void {
    this.pauseThumbnails();
    this.element('catalog-thumbnail-retry').hidden=true;
    const view=projectCatalogDiscovery(CATALOG_ENTRIES,this.discovery,{query:this.search.value});
    const ready=view.status==='ready';
    this.element('catalog-discovery-count').innerHTML=`已發現 <b>${view.discoveredCount??'—'}</b><span> / ${view.total}</span>`;
    this.element('catalog-list-view').hidden=!!this.selectedId;
    this.search.disabled=!ready;
    const status=this.element('catalog-status');status.hidden=ready;
    this.element('catalog-status-text').textContent=view.status==='loading'?'正在讀取發現紀錄…':view.status==='error'?'發現紀錄暫時無法讀取，請再試一次。':'';
    status.classList.toggle('failed',view.status==='error');this.element('catalog-retry').hidden=view.status!=='error'||!this.options.onRetry;
    this.results.replaceChildren(...view.cards.map(card=>this.card(card)));this.results.hidden=!ready||!view.cards.length;
    const empty=ready&&!view.cards.length;this.element('catalog-empty').hidden=!empty;
    this.element('catalog-empty-title').textContent='還沒有符合的物種';
    this.element('catalog-empty-description').textContent='搜尋只顯示已發現的生命。';
    if(empty&&!this.selectedId)this.options.onHidePreview?.();
    this.observeThumbnails();
  }
  private card(card:CatalogDiscoveryCard):HTMLLIElement {
    const item=document.createElement('li');
    if(!card.discovered) {
      item.className='catalog-card locked';item.setAttribute('aria-label',`第 ${number(card.index)} 號物種，未發現`);
      item.innerHTML=`<small class="catalog-card-number">${number(card.index)}</small><span class="catalog-card-question" aria-hidden="true">?</span><b>未發現</b>`;return item;
    }
    const {species}=card.entry,button=document.createElement('button');button.type='button';button.className='catalog-card discovered';button.dataset.catalogIndex=String(card.index);button.style.setProperty('--species-color',species.color);
    button.dataset.thumbnail='idle';
    button.innerHTML=`<small class="catalog-card-number">${number(card.index)}</small><span class="catalog-card-thumbnail loading" aria-hidden="true"></span><b>${escape(species.name)}</b><span class="catalog-card-arrow" aria-hidden="true">↗</span>`;
    button.setAttribute('aria-label',`查看${species.name}`);item.append(button);return item;
  }
  private canLoadThumbnails():boolean {
    return !this.destroyed&&this.dialog.open&&!document.hidden&&this.discovery.status==='ready'&&!this.selectedId&&!this.element('catalog-list-view').hidden&&!this.results.hidden;
  }
  private pauseThumbnails():void {
    this.thumbnailGeneration++;this.thumbnailObserver.disconnect();this.thumbnails.pause();
    for(const card of this.results.querySelectorAll<HTMLButtonElement>('button[data-thumbnail="loading"]'))card.dataset.thumbnail='idle';
  }
  private observeThumbnails():void {
    if(!this.canLoadThumbnails())return;
    for(const card of this.results.querySelectorAll<HTMLButtonElement>('button[data-thumbnail="idle"]'))this.thumbnailObserver.observe(card);
  }
  private currentThumbnail(card:HTMLButtonElement,speciesId:string,generation:number):boolean {
    return generation===this.thumbnailGeneration&&this.canLoadThumbnails()&&card.isConnected&&this.results.contains(card)
      &&CATALOG_ENTRIES[Number(card.dataset.catalogIndex)]?.species.id===speciesId&&!!discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,speciesId);
  }
  private async loadThumbnail(card:HTMLButtonElement,species:Species,generation:number):Promise<void> {
    if(!this.currentThumbnail(card,species.id,generation))return;
    const slot=card.querySelector<HTMLElement>('.catalog-card-thumbnail')!;card.dataset.thumbnail='loading';
    try {
      const url=await this.thumbnails.get(species);
      if(!this.currentThumbnail(card,species.id,generation))return;
      if(!url.startsWith('data:image/png;'))throw new Error('縮圖資料無效');
      const image=document.createElement('img');image.alt='';image.decoding='async';image.src=url;
      await image.decode();
      if(!this.currentThumbnail(card,species.id,generation))return;
      slot.replaceChildren(image);slot.classList.remove('loading','failed');card.dataset.thumbnail='ready';
    } catch {
      if(!this.currentThumbnail(card,species.id,generation))return;
      slot.textContent='外觀載入失敗';slot.classList.remove('loading');slot.classList.add('failed');card.dataset.thumbnail='failed';
      this.element('catalog-thumbnail-retry').hidden=false;
    }
  }
  private retryThumbnails():void {
    if(!this.canLoadThumbnails())return;
    this.pauseThumbnails();
    for(const card of this.results.querySelectorAll<HTMLButtonElement>('button[data-thumbnail="failed"]')) {
      const slot=card.querySelector<HTMLElement>('.catalog-card-thumbnail')!;
      slot.replaceChildren();slot.classList.remove('failed');slot.classList.add('loading');card.dataset.thumbnail='idle';
    }
    this.element('catalog-thumbnail-retry').hidden=true;this.observeThumbnails();
  }
  private showDetail(entry:CatalogEntry,focus=false):void {
    if(!discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,entry.species.id))return;
    this.selectedId=entry.species.id;this.renderList();this.renderDetail(entry);
    if(this.dialog.open)this.options.onSelect(entry.species);
    if(focus)this.element('catalog-back').focus({preventScroll:true});
  }
  private renderDetail(entry:CatalogEntry):void {
    this.element('catalog-detail-view').hidden=false;
    const {species}=entry;
    this.element('catalog-species-header').innerHTML=`<h3>${escape(species.name)}</h3><p>本作棲地 <b>${range(entry)}</b></p>`;
    this.element('catalog-preview').setAttribute('aria-label',`${species.name}的可旋轉遊戲模型`);
    const danger=entry.traits.filter(trait=>['toxic-meat','active-hunter','defensive'].includes(trait.id)).map(trait=>`<span class="catalog-trait${trait.id==='toxic-meat'?' toxic':''}">${escape(trait.label)}</span>`).join('');
    const knownNames=new Set(CATALOG_ENTRIES.filter(candidate=>discoveredCatalogEntry(CATALOG_ENTRIES,this.discovery,candidate.species.id)).map(candidate=>candidate.species.name));
    const preyNames=entry.preyNames.filter(name=>knownNames.has(name)),unknownPrey=entry.preyNames.length-preyNames.length;
    const prey=[...preyNames,...(unknownPrey?[`${unknownPrey} 種尚未發現的生物`]:[])].join('、');
    this.element('catalog-species-details').innerHTML=`${danger?`<div class="catalog-traits">${danger}</div>`:''}<p class="catalog-fact">${escape(species.fact)}</p><p class="catalog-reaction"><span>受威脅時</span>${escape(entry.reaction.replace(/^本作受威脅反應：/,''))}</p><details class="catalog-more"><summary>更多資料</summary><dl><div><dt>棲地</dt><dd>${escape(species.habitat)}</dd></div><div><dt>本作食物鏈</dt><dd>${escape(entry.dietLabel.replace(/^本作食物鏈：/,''))}${prey?`<small>獵物：${escape(prey)}</small>`:''}</dd></div></dl><ul>${entry.advice.map(advice=>`<li>${escape(advice)}</li>`).join('')}</ul><p>棲地與互動為本作選定設定；畫面體型不是實際長度。</p></details>`;
  }
}
