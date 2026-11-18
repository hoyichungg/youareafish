import { filterCatalog, type CatalogEntry } from '../shared/marine-catalog';

export type CatalogDiscoveryState = { status:'loading'|'ready'|'error'; discoveredSpecies:readonly string[]; error?:string };
export type CatalogDiscoveryFilter = 'all'|'discovered'|'undiscovered';
export type CatalogDiscoveryCard = { index:number; discovered:false } | { index:number; discovered:true; entry:CatalogEntry };
export type CatalogDiscoveryView = { status:CatalogDiscoveryState['status']; total:number; discoveredCount:number|null; cards:CatalogDiscoveryCard[] };

/** Only server-confirmed discoveries may contribute metadata or match a search. */
export function projectCatalogDiscovery(entries:readonly CatalogEntry[],state:CatalogDiscoveryState,options:{query?:string;filter?:CatalogDiscoveryFilter}={}):CatalogDiscoveryView {
  if(state.status!=='ready')return {status:state.status,total:entries.length,discoveredCount:null,cards:[]};
  const discovered=new Set(state.discoveredSpecies),known=entries.filter(entry=>discovered.has(entry.species.id));
  const query=options.query??'',searching=!!query.normalize('NFKC').trim();
  const matches=new Set(filterCatalog(known,{query}).map(entry=>entry.species.id));
  const filter=options.filter??'all',cards:CatalogDiscoveryCard[]=[];
  entries.forEach((entry,index)=>{
    if(discovered.has(entry.species.id)) {
      if(filter!=='undiscovered'&&matches.has(entry.species.id))cards.push({index,discovered:true,entry});
    } else if(!searching&&filter!=='discovered')cards.push({index,discovered:false});
  });
  // Keep the original catalog index for card identity while grouping discoveries first.
  cards.sort((a,b)=>Number(b.discovered)-Number(a.discovered));
  return {status:'ready',total:entries.length,discoveredCount:known.length,cards};
}

export function discoveredCatalogEntry(entries:readonly CatalogEntry[],state:CatalogDiscoveryState,id?:string):CatalogEntry|undefined {
  if(state.status!=='ready'||!id||!state.discoveredSpecies.includes(id))return;
  return entries.find(entry=>entry.species.id===id);
}
