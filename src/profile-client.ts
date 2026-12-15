import { DEFAULT_FISH_ID, getPlayableFish } from '../shared/playable-fish';
import type { ProfileView } from '../shared/types';
import { getSpecies, SPECIES } from '../shared/ecology';

export type ProfileState = {
  status: 'idle' | 'loading' | 'ready' | 'error'; profile: ProfileView | null;
  selected: string; token: string; serverId: string; error: string; busySpecies: string | null; storageWarning: boolean;
  /** Players across all rooms on this installation. Unknown is distinct from zero. */
  population?: number;
};
type ProfileStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type ProfileFetch = (url: string, init?: RequestInit) => Promise<Response>;
type ProfileResponse = { profile: ProfileView; token?: string };
export function profileAddress(websocketUrl: string): { base: string; scope: string } {
  const url=new URL(websocketUrl);
  if(!['ws:','wss:'].includes(url.protocol)||url.username||url.password)throw new Error('請先確認遊戲伺服器網址。');
  return {base:`${url.protocol==='wss:'?'https:':'http:'}//${url.host}`,scope:`${url.origin}${url.pathname}`};
}
export function validProfile(value: unknown): value is ProfileView {
  if(!value || typeof value!=='object')return false;
  const profile=value as ProfileView;
  if (profile.discoveredSpecies !== undefined && (!Array.isArray(profile.discoveredSpecies) || profile.discoveredSpecies.length > SPECIES.length || profile.discoveredSpecies.some(id => typeof id !== 'string' || !getSpecies(id)) || new Set(profile.discoveredSpecies).size !== profile.discoveredSpecies.length)) return false;
  return typeof profile.id==='string' && profile.id.length>0 && Number.isSafeInteger(profile.revision) && profile.revision>=0 && Number.isSafeInteger(profile.coins) && profile.coins>=0 && Number.isSafeInteger(profile.lifetimeXp) && profile.lifetimeXp>=0 && Array.isArray(profile.unlockedSpecies) && profile.unlockedSpecies.every(id=>typeof id==='string');
}
const messageOf=(error: unknown) => error instanceof Error ? error.name==='AbortError'?'連線逾時，請重試。':error.name==='TypeError'?'暫時連不上紀錄服務，請確認連線後重試。':error.message:'暫時無法讀取紀錄，請重試。';
const creationId=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),byte=>byte.toString(16).padStart(2,'0')).join('');

/** Currency and ownership come only from authenticated server responses. */
export class ProfileClient {
  private state: ProfileState = {status:'idle',profile:null,selected:DEFAULT_FISH_ID,token:'',serverId:'',error:'',busySpecies:null,storageWarning:false};
  private readonly listeners = new Set<(state: ProfileState)=>void>();
  private readonly requestFetch: ProfileFetch;
  private readonly storage?: ProfileStorage;
  private readonly memory = new Map<string,string>();
  private address = {base:'',scope:''};
  private configurationError = '';
  private pendingLoad: Promise<void> | null = null;
  private healthVersion = 0;
  constructor(websocketUrl: string, options: {fetch?: ProfileFetch;storage?: ProfileStorage} = {}) {
    this.requestFetch=options.fetch??((url,init)=>fetch(url,init));
    try {this.storage=options.storage??globalThis.localStorage;} catch {this.state.storageWarning=true;}
    try {this.address=profileAddress(websocketUrl);} catch {this.configurationError='請先確認遊戲伺服器網址。';}
  }
  getState(): Readonly<ProfileState> {return this.state;}
  subscribe(listener: (state: ProfileState)=>void): ()=>void {this.listeners.add(listener);listener(this.state);return()=>this.listeners.delete(listener);}
  private publish(): void {for(const listener of this.listeners)listener(this.state);}
  private key(name: string): string {return `fish:profile:${encodeURIComponent(this.address.scope)}:${encodeURIComponent(this.state.serverId)}:${name}`;}
  private read(name: string): string {
    const key=this.key(name);
    // Keep this session's credentials and choices even if browser storage later
    // becomes unavailable, or still contains an older value after a failed write.
    if(this.memory.has(key))return this.memory.get(key)!;
    try {const value=this.storage?.getItem(key)??'';this.memory.set(key,value);return value;}catch {this.state.storageWarning=true;return '';}
  }
  private write(name: string, value: string): void {
    const key=this.key(name);this.memory.set(key,value);
    try {if(!this.storage)throw new Error('storage unavailable');this.storage.setItem(key,value);}catch {this.state.storageWarning=true;}
  }
  private remove(name: string): void {const key=this.key(name);this.memory.set(key,'');try{this.storage?.removeItem(key);}catch{this.state.storageWarning=true;}}
  private async request(path: string, method='GET', body?: unknown, creationKey?: string): Promise<unknown> {
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    const headers:Record<string,string>={Accept:'application/json'};
    if(this.state.token)headers.Authorization=`Bearer ${this.state.token}`;
    if(body!==undefined)headers['Content-Type']='application/json';
    if(creationKey)headers['Idempotency-Key']=creationKey;
    try {
      const response=await this.requestFetch(`${this.address.base}${path}`,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,cache:'no-store'});
      const data:unknown=await response.json().catch(()=>null);
      if(!response.ok)throw new Error(data&&typeof data==='object'&&'error' in data&&typeof data.error==='string'?data.error:response.status===401?'無法讀取原有紀錄，請確認伺服器後重試。':'伺服器暫時無法處理，請重試。');
      return data;
    } finally {clearTimeout(timeout);}
  }
  private accept(response: unknown, requireToken=false): void {
    const data=response as ProfileResponse;
    if(!data || !validProfile(data.profile) || (requireToken&&(!data.token||typeof data.token!=='string')))throw new Error('收到的遊戲紀錄不完整，請重試。');
    if(this.state.profile && data.profile.id!==this.state.profile.id)throw new Error('紀錄身份不一致，請重新讀取。');
    if(this.state.profile && data.profile.revision<this.state.profile.revision)return;
    if(data.token) {this.state.token=data.token;this.write('token',data.token);}
    this.state.profile=data.profile;
    if(!getPlayableFish(this.state.selected)||!data.profile.unlockedSpecies.includes(this.state.selected))this.state.selected=data.profile.unlockedSpecies.find(id=>!!getPlayableFish(id))??DEFAULT_FISH_ID;
    this.write('selected',this.state.selected);
  }
  load(): Promise<void> {
    if(this.pendingLoad)return this.pendingLoad;
    if(this.state.busySpecies)return Promise.resolve();
    this.pendingLoad=this.loadOnce().finally(()=>{this.pendingLoad=null;});return this.pendingLoad;
  }
  private async loadOnce(): Promise<void> {
    this.healthVersion++;
    this.state.population = undefined;
    this.state.status='loading';this.state.error='';this.publish();
    try {
      if(this.configurationError)throw new Error(this.configurationError);
      // Never send an old server's bearer token to a different installation on the same URL.
      const {serverId, population}=await this.requestHealth();
      if(this.state.serverId!==serverId) {this.state.profile=null;this.state.token='';this.state.serverId=serverId;}
      this.state.population = population;
      this.state.token=this.read('token');this.state.selected=this.read('selected')||DEFAULT_FISH_ID;
      if(this.state.token)this.accept(await this.request('/api/profile'));
      else {
        const creationKey=this.read('pending-create')||creationId();this.write('pending-create',creationKey);
        this.accept(await this.request('/api/profile','POST',{},creationKey),true);this.remove('pending-create');
      }
      this.state.status='ready';
    } catch(error) {this.state.status='error';this.state.error=messageOf(error);}
    this.publish();
  }
  /** Landing-page refreshes must never switch profiles or send a bearer token. */
  async refreshPopulation(): Promise<void> {
    if (this.pendingLoad || this.state.status !== 'ready') return;
    const version = ++this.healthVersion;
    let population: number | undefined;
    try {
      const health = await this.requestHealth();
      if (health.serverId === this.state.serverId) population = health.population;
    } catch { /* A missing count does not invalidate a loaded profile. */ }
    // A later refresh or a full reload owns the current installation and count.
    if (version !== this.healthVersion || population === this.state.population) return;
    this.state.population = population;
    this.publish();
  }
  private async requestHealth(): Promise<{ serverId: string; population?: number }> {
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response=await this.requestFetch(`${this.address.base}/health`,{signal:controller.signal,cache:'no-store',headers:{Accept:'application/json'}});
      const data:unknown=await response.json().catch(()=>null);
      if(!response.ok||!data||typeof data!=='object'||!('serverId' in data)||typeof data.serverId!=='string'||!data.serverId)throw new Error('無法確認海域紀錄服務，請確認伺服器已更新後重試。');
      const count = 'players' in data ? data.players : undefined;
      const population = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
      return { serverId: data.serverId, population };
    } finally {clearTimeout(timeout);}
  }
  select(species: string): boolean {
    if(this.state.status!=='ready'||this.state.busySpecies||!getPlayableFish(species)||!this.state.profile?.unlockedSpecies.includes(species))return false;
    this.state.selected=species;this.write('selected',species);this.state.error='';this.publish();return true;
  }
  applyProfile(profile: ProfileView): boolean {
    if(!validProfile(profile)||!this.state.token||profile.id!==this.state.profile?.id||profile.revision<this.state.profile.revision)return false;
    this.accept({profile});this.publish();return true;
  }
  async unlock(species: string): Promise<boolean> {
    if(this.state.status!=='ready'||this.state.busySpecies||!getPlayableFish(species)||!this.state.profile)return false;
    if(this.state.profile.unlockedSpecies.includes(species))return true;
    this.state.busySpecies=species;this.state.error='';this.publish();
    let success=false;
    try {this.accept(await this.request('/api/profile/unlock','POST',{species}));success=!!this.state.profile.unlockedSpecies.includes(species);if(!success)throw new Error('解鎖尚未完成，請重試。');}
    catch(error) {
      // A lost response may already have charged successfully. Read ownership before any retry.
      try {this.accept(await this.request('/api/profile'));success=!!this.state.profile?.unlockedSpecies.includes(species);}
      catch {this.state.status='error';}
      if(!success)this.state.error=messageOf(error);
    }
    this.state.busySpecies=null;this.publish();return success;
  }
}
