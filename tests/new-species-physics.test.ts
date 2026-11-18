import test from 'node:test';
import assert from 'node:assert/strict';
import { getSpecies } from '../shared/ecology.ts';
import { creatureFloorClearance } from '../server/simulation.ts';
import { expandedSpeciesParts } from '../src/expanded-species-models.ts';

test('new tall fins and long tails fit their full pitching seabed reserves', () => {
  for (const id of ['yellow-tang', 'moorish-idol', 'orange-roughy', 'giant-trevally', 'chambered-nautilus', 'leopard-coral-grouper', 'great-barracuda', 'grenadier', 'sablefish']) {
    const species = getSpecies(id)!, parts = expandedSpeciesParts(id, species.color)!;
    const size = species.sizeRange[1], clearance = creatureFloorClearance(species, size);
    for (const part of parts) {
      const positions = part.geometry.getAttribute('position');
      for (let i=0; i<positions.count; i++) {
        // The full 3D radius covers any heading and pitch, not only the horizontal rest pose.
        const extent = Math.hypot(positions.getX(i), positions.getY(i), positions.getZ(i))*size;
        assert.ok(extent < clearance, `${id} must not put its banner, jaw or tail through the bed when pitching`);
      }
      part.geometry.dispose();
    }
  }
});
