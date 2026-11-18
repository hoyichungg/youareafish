import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_ENTRIES } from '../shared/marine-catalog.ts';
import { discoveredCatalogEntry, projectCatalogDiscovery, type CatalogDiscoveryState } from '../src/catalog-discovery.ts';

test('undiscovered cards contain only a stable slot and never expose species metadata',()=>{
  const state:CatalogDiscoveryState={status:'ready',discoveredSpecies:['anchovy','anchovy','invalid-species']};
  const view=projectCatalogDiscovery(CATALOG_ENTRIES,state);
  assert.equal(view.total,70);assert.equal(view.discoveredCount,1);assert.equal(view.cards.length,70);
  for(const card of view.cards)if(!card.discovered)assert.deepEqual(Object.keys(card).sort(),['discovered','index']);
  const whaleIndex=CATALOG_ENTRIES.findIndex(entry=>entry.species.id==='sperm-whale');
  assert.deepEqual(view.cards[whaleIndex],{index:whaleIndex,discovered:false});
  assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES,state,'sperm-whale'),undefined);
});

test('searching an undiscovered true name or English ID cannot distinguish it from a nonexistent animal',()=>{
  const state:CatalogDiscoveryState={status:'ready',discoveredSpecies:['anchovy']};
  for(const query of ['抹香鯨','sperm-whale','NONEXISTENT ANIMAL'])assert.deepEqual(projectCatalogDiscovery(CATALOG_ENTRIES,state,{query}).cards,[]);
  const found=projectCatalogDiscovery(CATALOG_ENTRIES,state,{query:'ANCHOVY'}).cards;
  assert.equal(found.length,1);assert.ok(found[0].discovered);assert.equal(found[0].entry.species.id,'anchovy');
  const unlocked=projectCatalogDiscovery(CATALOG_ENTRIES,{...state,discoveredSpecies:['anchovy','sperm-whale']},{query:'sperm whale'}).cards;
  assert.equal(unlocked.length,1);assert.ok(unlocked[0].discovered);assert.equal(unlocked[0].entry.species.id,'sperm-whale');
});

test('loading, errors and profile replacement revoke previous detail access before another ready profile arrives',()=>{
  const all=CATALOG_ENTRIES.map(entry=>entry.species.id),old:CatalogDiscoveryState={status:'ready',discoveredSpecies:all};
  assert.ok(discoveredCatalogEntry(CATALOG_ENTRIES,old,'sperm-whale'));
  for(const status of ['loading','error'] as const) {
    const state={status,discoveredSpecies:all};const view=projectCatalogDiscovery(CATALOG_ENTRIES,state);
    assert.equal(view.discoveredCount,null);assert.deepEqual(view.cards,[]);assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES,state,'sperm-whale'),undefined);
  }
  const replacement:CatalogDiscoveryState={status:'ready',discoveredSpecies:[]};
  assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES,replacement,'sperm-whale'),undefined);
  assert.equal(projectCatalogDiscovery(CATALOG_ENTRIES,replacement).discoveredCount,0);
});
