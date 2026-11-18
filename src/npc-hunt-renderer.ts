import * as THREE from 'three';
import { WORLD,type RoomSnapshot,type Vec } from '../shared/types';
import { terrainBlocksView,visibleNpcHunts } from './npc-hunt-visibility';

const world=(point:Vec)=>new THREE.Vector3(point.x-WORLD.width/2,700-(point.depth??260),point.y-WORLD.height/2);
const simulation=(point:THREE.Vector3):Vec=>({x:point.x+WORLD.width/2,y:point.z+WORLD.height/2,depth:700-point.y});
const CAPACITY=3;

/** Three understated dashed relations, separate from the player's solid targeting reticle. */
export class NpcHuntRenderer {
  private readonly group=new THREE.Group();
  private readonly links:{line:THREE.Line<THREE.BufferGeometry,THREE.LineDashedMaterial>;ring:THREE.Mesh<THREE.TorusGeometry,THREE.MeshBasicMaterial>}[]=[];
  constructor(parent:THREE.Group) {
    this.group.name='actual-npc-hunts';parent.add(this.group);
    for(let i=0;i<CAPACITY;i++) {
      const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]);
      const line=new THREE.Line(geometry,new THREE.LineDashedMaterial({color:'#cbbb85',transparent:true,opacity:.34,dashSize:9,gapSize:10,depthWrite:false}));
      const ring=new THREE.Mesh(new THREE.TorusGeometry(1,.018,4,28),new THREE.MeshBasicMaterial({color:'#cbbb85',transparent:true,opacity:.38,depthWrite:false}));
      ring.rotation.x=Math.PI/2;line.frustumCulled=false;line.visible=ring.visible=false;this.group.add(line,ring);this.links.push({line,ring});
    }
  }
  clear():void {for(const link of this.links)link.line.visible=link.ring.visible=false;}
  update(snapshot:RoomSnapshot,camera:THREE.PerspectiveCamera,position:(id:string)=>THREE.Vector3|undefined):void {
    this.clear();let count=0;
    for(const hunt of visibleNpcHunts(snapshot,simulation(camera.position),Infinity)) {
      const from=position(hunt.hunter.id)??world(hunt.hunter),to=position(hunt.prey.id)??world(hunt.prey);
      const a=from.clone().project(camera),b=to.clone().project(camera);
      if([a,b].some(point=>Math.abs(point.x)>1.15||Math.abs(point.y)>1.15||point.z< -1||point.z>1)||terrainBlocksView(simulation(from),simulation(to)))continue;
      const link=this.links[count++],direction=to.clone().sub(from),length=direction.length();
      direction.normalize();
      const start=from.clone().addScaledVector(direction,Math.min(length*.32,hunt.hunter.size*.9));
      const end=to.clone().addScaledVector(direction,-Math.min(length*.28,hunt.prey.size*1.12));
      const vertices=link.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      vertices.setXYZ(0,start.x,start.y,start.z);vertices.setXYZ(1,end.x,end.y,end.z);vertices.needsUpdate=true;link.line.computeLineDistances();
      link.line.material.opacity=hunt.phase==='striking'?.45:.3;link.line.visible=true;
      link.ring.position.copy(to);link.ring.scale.setScalar(Math.max(10,hunt.prey.size*1.18));link.ring.visible=true;
      if(count>=CAPACITY)break;
    }
  }
  dispose():void {this.group.removeFromParent();for(const {line,ring}of this.links){line.geometry.dispose();line.material.dispose();ring.geometry.dispose();ring.material.dispose();}}
}
