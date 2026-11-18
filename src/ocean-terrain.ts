import * as THREE from 'three';
import { depthToMeters, seafloorDepth } from '../shared/ecology';
import { WORLD } from '../shared/types';

export const TERRAIN_TILE_SIZE=2000;
export const TERRAIN_GRID_SIZE=62.5;
const WATER_TOP=700;

/** Independent chunks keep distant parts of the large ocean out of the draw list. */
export function createOceanTerrain():THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[] {
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.98,metalness:0});
  const tiles:THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[]=[];
  const sand=new THREE.Color('#8a9782'),reef=new THREE.Color('#3c6c63'),slope=new THREE.Color('#334d58'),abyss=new THREE.Color('#25313f');
  for(let x=-TERRAIN_TILE_SIZE;x<WORLD.width+TERRAIN_TILE_SIZE;x+=TERRAIN_TILE_SIZE)for(let y=-TERRAIN_TILE_SIZE;y<WORLD.height+TERRAIN_TILE_SIZE;y+=TERRAIN_TILE_SIZE) {
    const centerX=x+TERRAIN_TILE_SIZE/2,centerY=y+TERRAIN_TILE_SIZE/2;
    const geometry=new THREE.PlaneGeometry(TERRAIN_TILE_SIZE,TERRAIN_TILE_SIZE,TERRAIN_TILE_SIZE/TERRAIN_GRID_SIZE,TERRAIN_TILE_SIZE/TERRAIN_GRID_SIZE).rotateX(-Math.PI/2);
    const positions=geometry.getAttribute('position'),colors=new Float32Array(positions.count*3);
    for(let i=0;i<positions.count;i++) {
      const px=positions.getX(i)+centerX,py=positions.getZ(i)+centerY,depth=seafloorDepth(px,py),meters=depthToMeters(depth);
      positions.setY(i,WATER_TOP-depth);
      const mottled=(Math.sin(px/65)*Math.cos(py/90)+1)/2;
      const color=meters<80?sand.clone().lerp(reef,.32+mottled*.55):slope.clone().lerp(abyss,Math.min(1,(meters-80)/1000));
      colors.set([color.r,color.g,color.b],i*3);
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));geometry.computeVertexNormals();geometry.computeBoundingSphere();
    const tile=new THREE.Mesh(geometry,material);tile.position.set(centerX-WORLD.width/2,0,centerY-WORLD.height/2);tiles.push(tile);
  }
  return tiles;
}

/** Useful landmarks remain tied to real map coordinates, including the landing scene. */
export const NURSERY_SCENE_ANCHOR={x:600-WORLD.width/2,z:1050-WORLD.height/2} as const;
