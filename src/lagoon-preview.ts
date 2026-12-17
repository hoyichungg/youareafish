import * as THREE from 'three';
import { createPlayableFish, type PlayableFishRig } from './player-fish-models';
import { SharkMotionTracker, animateSharkRig, type SharkAnimationRig } from './shark-motion';

/** The menu reuses the game's WebGL context, with one portrait rig and no world draw calls. */
export class LagoonPreview {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1,1,1,-1,1,6000);
  private readonly stage = document.getElementById('preview-stage')!;
  private readonly motion = new SharkMotionTracker();
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly events = new AbortController();
  private rig?: PlayableFishRig;
  private species = '';
  private color = '';
  private drag?: {id:number; x:number; turn:number};
  private turn = 0;
  private yaw = 0;
  private center = new THREE.Vector3();
  private size = new THREE.Vector3();
  private entered = 0;

  constructor(private readonly disposeObject: (object: THREE.Object3D) => void) {
    this.camera.position.z = 3000;
    const key = new THREE.DirectionalLight('#fff5e9',2.5);
    key.position.set(-4,6,4);
    const rim = new THREE.DirectionalLight('#a3f7ff',5.4);
    rim.position.set(3,5,-3);
    this.scene.add(new THREE.HemisphereLight('#fff5cf','#a2d4ff',1.8), key, rim);
    const options = { signal: this.events.signal };
    this.stage.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.drag || (e.target as Element).closest('button')) return;
      this.stage.setPointerCapture(e.pointerId);
      this.drag = {id:e.pointerId, x:e.clientX, turn:this.turn};
    },options);
    this.stage.addEventListener('pointermove', e => {
      if (this.drag?.id !== e.pointerId) return;
      this.turn = this.drag.turn + (e.clientX-this.drag.x) * 6 / this.stage.clientWidth;
    },options);
    this.stage.addEventListener('lostpointercapture', e => {
      if (this.drag?.id !== e.pointerId) return;
      this.drag = undefined;
      this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
      this.turn = 0;
    },options);
  }

  select(species:string, color:string): void {
    if (this.species === species && this.color === color) return;
    if (this.rig) {
      this.scene.remove(this.rig.group);
      this.disposeObject(this.rig.group);
    }
    if (this.species !== species) this.entered = performance.now()/1000;
    this.species = species;
    this.color = color;
    this.rig = createPlayableFish(species,color,'preview');
    this.scene.add(this.rig.group);
    const bounds = new THREE.Box3().setFromObject(this.rig.group,true);
    bounds.getCenter(this.center);
    bounds.getSize(this.size);
  }

  resize(width:number, height:number):void {
    Object.assign(this.camera, { left:0, right:width, top:0, bottom:-height });
    this.camera.updateProjectionMatrix();
  }

  render(renderer: THREE.WebGLRenderer, time:number, dt:number):void {
    if (!this.rig) return;
    const {group,tail,fins} = this.rig;
    const rect = this.stage.getBoundingClientRect();
    const t = this.reduced.matches ? 0 : time;
    const entry = this.reduced.matches ? 0 : Math.exp(-Math.max(0,time-this.entered)*6);
    this.yaw += (this.turn-this.yaw)*(1-Math.exp(-dt*(this.drag ? 23 : 5)));
    const yaw = Math.PI+.47+Math.cos(t*.81)*.085+this.yaw;
    const width = Math.max(rect.width - (rect.width > 400 ? 96 : 72), 50);
    // Leave vertical room for tail movement as the fish rolls in a short viewport.
    const scale = Math.min(width/this.size.x, rect.height*.92/(this.size.y + .085*this.size.x))*(1-entry*.12);
    group.scale.setScalar(scale);
    group.rotation.set(.12+.055*Math.sin(t*.7),yaw,.072+Math.sin(t*.98)*.04,'YXZ');
    // Rotate the bounds centre with the rig so banking doesn't push the tail offscreen.
    group.position.copy(this.center).applyQuaternion(group.quaternion).multiplyScalar(-scale);
    group.position.x += rect.left + rect.width/2 + scale*(.045*Math.sin(t*.92) + entry*.28);
    group.position.y += -rect.top - rect.height/2 + scale*.043*Math.sin(t*1.45);
    if ('deform' in this.rig) {
      const pose=this.motion.update({id:'preview',species:this.species,size:20,x:1000+t*80,y:1000,depth:260,angle:0},t,this.reduced.matches?0:dt);
      animateSharkRig(this.rig as PlayableFishRig & SharkAnimationRig,pose);
    } else {
      tail.rotation.y = Math.sin(t*3.6)*.23;
      fins.forEach((fin,index)=>{fin.rotation.x=Math.sin(t*3.2+index)*.19;fin.rotation.y=Math.sin(t*3+index)*.13;});
    }
    renderer.render(this.scene,this.camera);
  }

  dispose():void {
    this.events.abort();
    this.disposeObject(this.scene);
    this.motion.clear();
  }
}
