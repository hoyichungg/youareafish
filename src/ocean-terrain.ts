import * as THREE from 'three';
import { depthToMeters, seafloorDepth } from '../shared/ecology';
import { WORLD } from '../shared/types';

export const TERRAIN_TILE_SIZE = 2000;
export const TERRAIN_GRID_SIZE = 62.5;
const WATER_TOP = 700;
const cells = TERRAIN_TILE_SIZE / TERRAIN_GRID_SIZE;

export type ReefFootprint = { x: number; y: number; radius: number };

/** Ground the fixed outcrops and kelp in the sand without a shadow-map pass. */
function shadeRoots(colors: Float32Array, roots: ReefFootprint[], x: number, y: number) {
  for (const root of roots) {
    const r = root.radius / TERRAIN_GRID_SIZE;
    const cx = (root.x - x) / TERRAIN_GRID_SIZE, cy = (root.y - y) / TERRAIN_GRID_SIZE;
    if (cx < -r || cy < -r || cx > cells + r || cy > cells + r) continue;
    for (let j = Math.max(0, Math.ceil(cy - r)); j <= Math.min(cells, cy + r); j++) {
      for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(cells, cx + r); i++) {
        const weight = 1 - THREE.MathUtils.smoothstep(Math.hypot(i - cx, j - cy), 0, r);
        const offset = (j * (cells + 1) + i) * 3;
        colors[offset] *= 1 - .93 * weight;
        colors[offset + 1] *= 1 - .8 * weight;
        colors[offset + 2] *= 1 - .4 * weight;
      }
    }
  }
}

/** Independent chunks keep distant parts of the large ocean out of the draw list. */
export function createOceanTerrain(roots: ReefFootprint[] = []): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .98, metalness: 0 });
  material.defines = { ...material.defines, REEF_SAND: 1 };
  const tiles: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  const sand = new THREE.Color('#ffdf86'), reef = new THREE.Color('#04b8c7');
  const slope = new THREE.Color('#285590'), abyss = new THREE.Color('#292752');
  const color = new THREE.Color();
  for (let x = -TERRAIN_TILE_SIZE; x < WORLD.width + TERRAIN_TILE_SIZE; x += TERRAIN_TILE_SIZE) {
    for (let y = -TERRAIN_TILE_SIZE; y < WORLD.height + TERRAIN_TILE_SIZE; y += TERRAIN_TILE_SIZE) {
      const centerX = x + TERRAIN_TILE_SIZE / 2, centerY = y + TERRAIN_TILE_SIZE / 2;
      const geometry = new THREE.PlaneGeometry(TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE, cells, cells).rotateX(-Math.PI / 2);
      const positions = geometry.getAttribute('position'), colors = new Float32Array(positions.count * 3);
      for (let i = 0; i < positions.count; i++) {
        const px = positions.getX(i) + centerX, py = positions.getZ(i) + centerY;
        const depth = seafloorDepth(px, py), meters = depthToMeters(depth);
        positions.setY(i, WATER_TOP - depth);
        // Sweeping banks of sand give the shallows a readable silhouette from above.
        const bed = Math.sin(px / 260 + 1.1 * Math.cos(py / 165)) + .5 * Math.sin(py / 91 - px / 132);
        const shoal = THREE.MathUtils.smoothstep(bed, -.94, .86);
        color.copy(reef).lerp(sand, shoal * .72)
          .lerp(slope, THREE.MathUtils.smoothstep(meters, 55, 135))
          .lerp(abyss, THREE.MathUtils.smoothstep(meters, 135, 1300));
        color.toArray(colors, i * 3);
      }
      shadeRoots(colors, roots, x, y);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const tile = new THREE.Mesh(geometry, material);
      tile.position.set(centerX - WORLD.width / 2, 0, centerY - WORLD.height / 2);
      tiles.push(tile);
    }
  }
  return tiles;
}

/** Useful landmarks remain tied to real map coordinates, including the landing scene. */
export const NURSERY_SCENE_ANCHOR = { x: 600 - WORLD.width / 2, z: 1050 - WORLD.height / 2 } as const;
