import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getSpecies, seafloorDepth, type Species } from '../shared/ecology';
import { WORLD, type Food } from '../shared/types';
import { giantSquidParts, whaleParts, type LargeSpeciesMotion } from './large-species-models';
import { distinctSpeciesParts } from './distinct-species-models';
import { expandedSpeciesParts } from './expanded-species-models';
import { SquidTentacleRenderer } from './squid-tentacle-renderer';
import { isTentacleSquid, SQUID_RULES } from '../shared/squid';
import { CreatureMotionTracker,creatureHitStrength } from './creature-motion';
import { creatureAttackPhase, predatorJawOpening } from './npc-attack-cues';
import { WhaleSharkRenderer } from './whale-shark-renderer';

type Motion = LargeSpeciesMotion | 'bell' | 'arms' | 'left-fin' | 'right-fin' | 'crab-leg' | 'claw-left' | 'claw-right' | 'octopus-arm' | 'shrimp-tail';
type Part = { mesh: THREE.InstancedMesh; motion?: Motion; phase?: number; pivot?: THREE.Vector3 };
type Batch = { species: Species; parts: Part[]; count: number; groundClearance: number };
const CAPACITY = 256;
const origin = new THREE.Vector3();
const fallback = { fish: 'anchovy', shrimp: 'prawn', starfish: 'bat-star', pufferfish: 'pufferfish', jellyfish: 'moon-jelly', squid: 'glass-squid', crab: 'rock-crab', octopus: 'reef-octopus', whale:'blue-whale', ray:'stingray', turtle:'green-turtle', urchin:'sea-urchin', cucumber:'sea-pig', meat: '__meat' } as const;
/** Source species describes nutrition; a defeated creature always renders as a meat chunk. */
export const foodRenderKey = (food: Food): string => food.kind === 'meat' ? '__meat' : getSpecies(food.species)?.id ?? fallback[food.kind];
const sphere = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => new THREE.SphereGeometry(1, 12, 8).scale(sx, sy, sz).translate(x, y, z);
const curve = (points: number[][], radius: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p as [number, number, number]))), 10, radius, 4, false);
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(g => g.index ? g.toNonIndexed() : g);
  const result = mergeGeometries(normalized, false)!;
  for (const geometry of new Set([...parts, ...normalized])) geometry.dispose();
  return result;
}
function fin(points: number[][], thickness = .06): THREE.BufferGeometry {
  const shape = new THREE.Shape(); points.forEach((p, i) => i ? shape.lineTo(p[0], p[1]) : shape.moveTo(p[0], p[1])); shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false }).translate(0, 0, -thickness / 2);
}

/** Shared procedural geometry, one draw call per species/material/animated part. */
export class MarineSpeciesRenderer {
  getPosition(id: string): THREE.Vector3 | undefined { return this.poses.get(id)?.position.clone(); }
  /** The actual interpolated model pose, including the animated arm attachment. */
  getMatrix(id: string, attachment?: 'arms'): THREE.Matrix4 | undefined {
    const pose = this.poses.get(id);
    return (attachment === 'arms' ? pose?.arms : pose?.matrix)?.clone();
  }
  private readonly batches = new Map<string, Batch>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly transform = new THREE.Object3D();
  private readonly hinge = new THREE.Matrix4();
  private readonly offset = new THREE.Vector3();
  private readonly warningRings: THREE.InstancedMesh;
  private readonly meatParts: THREE.InstancedMesh[];
  private readonly poses = new Map<string, { position: THREE.Vector3; angle: number; pitch: number; bank: number; phase?: number; matrix?: THREE.Matrix4; arms?: THREE.Matrix4 }>();
  private readonly tentacles: SquidTentacleRenderer;
  private readonly motion = new CreatureMotionTracker();
  private readonly whaleSharks: WhaleSharkRenderer;

  constructor(private readonly parent: THREE.Object3D) {
    this.whaleSharks = new WhaleSharkRenderer(parent);
    this.tentacles=new SquidTentacleRenderer(parent);
    this.warningRings = new THREE.InstancedMesh(new THREE.TorusGeometry(1, .025, 5, 32).rotateX(Math.PI/2), new THREE.MeshBasicMaterial({ color:'#ffffff', transparent:true, opacity:.7, depthWrite:false }), CAPACITY);
    this.warningRings.count=0; this.warningRings.frustumCulled=false; parent.add(this.warningRings);
    this.meatParts = [
      new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1).scale(1.2,.76,.9), new THREE.MeshStandardMaterial({ color:'#e9a28c',roughness:.7 }), CAPACITY),
      new THREE.InstancedMesh(merge([curve([[-.78,.35,.53],[-.32,.63,.58],[.2,.65,.54],[.78,.36,.49]],.085),curve([[-.65,-.18,.76],[-.12,.1,.89],[.55,.16,.68]],.065)]), new THREE.MeshStandardMaterial({color:'#ffe6bf',roughness:.7}), CAPACITY),
    ];
    for (const part of this.meatParts) { part.count=0;part.frustumCulled=false;part.instanceMatrix.setUsage(THREE.DynamicDrawUsage);parent.add(part); }
  }

  clear(): void {
    this.whaleSharks.clear();
    this.tentacles.clear();
    this.motion.clear();
    this.poses.clear(); this.warningRings.count = 0;
    for(const part of this.meatParts)part.count=0;
    for (const batch of this.batches.values()) for (const part of batch.parts) part.mesh.count = 0;
  }

  dispose():void {this.tentacles.dispose();this.whaleSharks.dispose();}

  // T(pivot) R T(-pivot) has translation pivot - R * pivot. Reuse scratch
  // space instead of allocating four matrices per animated fin per frame.
  private rotatePart(rotation: THREE.Matrix4, pivot = origin): void {
    this.offset.copy(pivot).applyMatrix4(rotation).negate().add(pivot);
    this.transform.matrix.multiply(rotation.setPosition(this.offset));
  }

  update(foods: Food[], time: number, dt: number, camera?: THREE.Vector3, snapshotOffset=0,snapshotTime=time-snapshotOffset): void {
    for (const batch of this.batches.values()) batch.count = 0;
    let warningCount = 0, meatCount = 0;
    const ids = new Set<string>(), visibleFoods:Food[]=[], smoothing = 1 - Math.exp(-dt * 14);
    for (const food of foods) {
      if(camera && Math.hypot(food.x-WORLD.width/2-camera.x,700-(food.depth??260)-camera.y,food.y-WORLD.height/2-camera.z)>2200+food.size*4)continue;
      if(foodRenderKey(food)==='__meat') {
        if(meatCount>=CAPACITY)continue;
        this.transform.position.set(food.x-WORLD.width/2,700-(food.depth??260)+Math.sin(time*1.6+food.x)*.45,food.y-WORLD.height/2);
        this.transform.rotation.set(.12,(food.angle??0)+Math.sin(time*.5+food.y)*.06,.18);this.transform.scale.setScalar(food.size);this.transform.updateMatrix();
        for(const part of this.meatParts) {part.setMatrixAt(meatCount,this.transform.matrix);part.setColorAt(meatCount,new THREE.Color((food.toxic||getSpecies(food.species)?.toxic)?'#bb78b3':'#ffffff'));}
        meatCount++;continue;
      }
      const species = getSpecies(foodRenderKey(food));
      if (species?.id === 'whale-shark') {
        ids.add(food.id);
        const position = new THREE.Vector3(food.x-WORLD.width/2,700-(food.depth??260),food.y-WORLD.height/2);
        let pose = this.poses.get(food.id);
        if (!pose) { pose = { position, angle: -(food.angle??0), pitch: 0, bank: 0 }; this.poses.set(food.id,pose); }
        else {
          if (pose.position.distanceTo(position)>250) pose.position.copy(position); else pose.position.lerp(position,smoothing);
          pose.angle += Math.atan2(Math.sin(-(food.angle??0)-pose.angle),Math.cos(-(food.angle??0)-pose.angle))*smoothing;
        }
        pose.matrix = this.whaleSharks.update(food,pose.position,pose.angle,snapshotTime,snapshotTime+snapshotOffset,dt);
        continue;
      }
      let batch = species && this.batches.get(species.id);
      if(species&&!batch&&!species.predator){batch=this.createSpecies(species);this.batches.set(species.id,batch);}
      if (!batch || batch.count >= CAPACITY) continue;
      visibleFoods.push(food);
      ids.add(food.id);
      let pose = this.poses.get(food.id);
      const tentacle= isTentacleSquid(food.species)?food.tentacleAttack:undefined;
      const attackActive=!!tentacle&&tentacle.phase!=='cooldown';
      const position = new THREE.Vector3(food.x - WORLD.width / 2, species?.benthic ? 700 - seafloorDepth(food.x, food.y) + food.size * batch.groundClearance : 700 - (food.depth ?? 260), food.y - WORLD.height / 2);
      const yaw = -(food.angle ?? 0), pitch = food.pitch ?? 0;
      if (!pose || attackActive || pose.position.distanceToSquared(position) > 250 ** 2) {
        pose = { position, angle: yaw, pitch, bank: 0 };
        this.poses.set(food.id, pose);
      } else {
        pose.position.lerp(position, smoothing);
        const turn = Math.atan2(Math.sin(yaw - pose.angle), Math.cos(yaw - pose.angle));
        pose.bank += (THREE.MathUtils.clamp(-turn * .65, -.21, .21) - pose.bank) * (1 - Math.exp(-dt * 6));
        pose.angle += turn * smoothing;
        pose.pitch += (pitch - pose.pitch) * smoothing;
      }
      const index = batch.count++, state = food.behavior?.state ?? 'idle', busy = state === 'fleeing' || state === 'attacking';
      const attackPhase=creatureAttackPhase(food);
      const propulsion=this.motion.update(food,snapshotTime,dt),phase=propulsion.phase,effort=propulsion.effort;
      pose.phase = phase;
      const {kind, id, benthic} = batch.species;
      const swim = !benthic && (kind === 'fish' || kind === 'pufferfish') && id !== 'ocean-sunfish';
      const stroke = Math.sin(phase), pulse = Math.sin(phase * .56), drive = Math.sqrt(effort);
      const bob = benthic || attackActive ? 0 : pulse * Math.min(4, food.size * (kind === 'jellyfish' ? .16 : .085));
      // The body leads the caudal fin. Keep every marking, jaw and eye on the
      // same frame and let a turn lean into the new heading, then settle.
      const bodyYaw = pose.angle + (swim ? Math.sin(phase + 1.15) * (.042 + .065 * drive) : 0);
      const roll = swim ? pose.bank + stroke * .038 : 0;
      const bodyPitch = pose.pitch + (swim ? pulse * (id === 'seahorse' ? .13 : .036) : kind === 'shrimp' && !benthic ? stroke * .09 : 0);
      const tint=new THREE.Color(attackPhase==='warning'?'#ffe6c2':attackPhase==='striking'?'#ffb3a1':'#ffffff').lerp(new THREE.Color('#f68f83'),creatureHitStrength(food.lastHitAt,snapshotTime+snapshotOffset));
      for (const part of batch.parts) {
        this.transform.position.copy(pose.position);
        this.transform.position.y += bob;
        this.transform.rotation.set(roll, bodyYaw, bodyPitch, 'YZX');
        this.transform.scale.setScalar(food.size);
        const mantle = kind === 'squid' && id !== 'chambered-nautilus' && part === batch.parts[0];
        if (mantle && !attackActive) {
          this.transform.scale.y *= 1 + stroke * .065;
          this.transform.scale.z *= 1 + stroke * .065;
        }
        if (part.motion === 'bell' || (kind === 'jellyfish' && part === batch.parts[0])) {
          this.transform.scale.x *= 1 + stroke * .105;
          this.transform.scale.y *= 1 - stroke * .15;
          this.transform.scale.z *= 1 + stroke * .105;
        }
        if (part.motion === 'arms') this.transform.rotation.z += Math.sin(phase - .65) * .105;
        if(attackActive&&(part.motion==='arms'||part.motion==='squid-arms')) {
          const collected=tentacle!.phase==='aiming'?Math.min(1,(tentacle!.elapsed+snapshotOffset)/SQUID_RULES.aimingSeconds):tentacle!.phase==='retracting'?Math.max(0,1-(tentacle!.elapsed+snapshotOffset)/SQUID_RULES.retractingSeconds):1;
          this.transform.scale.y*=1-collected*.35;this.transform.scale.z*=1-collected*.35;
        }
        if (part.motion === 'left-fin') this.transform.rotation.x = Math.sin(phase * 1.7) * .28;
        if (part.motion === 'right-fin') this.transform.rotation.x = -Math.sin(phase * 1.7) * .28;
        if (part.motion === 'crab-leg') this.transform.rotation.y += Math.sin(phase * 1.8 + (part.phase ?? 0)) * (busy ? .12 : .055);
        if (part.motion === 'octopus-arm') {
          const wave = phase + (part.phase ?? 0);
          this.transform.rotation.y += Math.sin(wave) * .15;
          const spread = (busy ? .78 : 1) + .065 * Math.cos(wave);
          this.transform.scale.x *= spread;
          this.transform.scale.z *= spread;
        }
        this.transform.updateMatrix();
        const {motion, pivot, phase: lag = 0} = part;
        switch (motion) {
          case 'swim-tail': {
            const longTail = (pivot?.x ?? 0) >= 0;
            const sweep = longTail ? .105 + .16 * drive : .24 + .32 * drive;
            this.rotatePart(this.hinge.makeRotationY(stroke * sweep + pose.bank * .35), pivot);
            break;
          }
          case 'shrimp-tail':
            this.rotatePart(this.hinge.makeRotationZ(stroke * (.18 + drive * .26)), pivot);
            break;
          case 'whale-tail':
            this.rotatePart(this.hinge.makeRotationZ(Math.sin(phase * .74) * (.21 + effort * .15)), pivot);
            break;
          case 'whale-left-flipper': case 'whale-right-flipper':
            this.rotatePart(this.hinge.makeRotationX(Math.sin(phase * .5) * (.13 + effort * .08) * (motion === 'whale-left-flipper' ? -1 : 1)), pivot);
            break;
          case 'ray-left': case 'ray-right':
            this.rotatePart(this.hinge.makeRotationX(stroke * (benthic ? .21 : .33 + effort * .12) * (motion === 'ray-left' ? -1 : 1)), pivot);
            break;
          case 'dumbo-ear':
            this.rotatePart(this.hinge.makeRotationX(Math.sin(phase + lag) * .35), pivot);
            break;
          case 'sunfish-dorsal': case 'sunfish-anal':
            this.rotatePart(this.hinge.makeRotationX(stroke * (.18 + effort * .12) * (motion === 'sunfish-anal' ? -1 : 1)), pivot);
            break;
          case 'jelly-streamer':
            this.rotatePart(this.hinge.makeRotationZ(Math.sin(phase * .8 + lag) * .12), pivot);
            break;
          case 'squid-arms': case 'squid-tentacle':
            this.rotatePart(this.hinge.makeRotationZ(Math.sin(phase - .65) * .13), pivot);
            break;
          case 'claw-left': case 'claw-right': {
            const opening = state === 'warning' ? .5 : state === 'attacking' ? .03 : .16 + stroke * .035;
            this.rotatePart(this.hinge.makeRotationY(motion === 'claw-left' ? -opening : opening), pivot);
            break;
          }
          case 'predator-jaw':
            this.rotatePart(this.hinge.makeRotationZ(-predatorJawOpening(food,snapshotOffset)), pivot);
            break;
          case 'walking-leg':
            this.rotatePart(this.hinge.makeRotationY(Math.sin(phase + lag) * (.025 + effort * .11)), pivot);
            break;
        }
        if (part === batch.parts[0]) (pose.matrix ??= new THREE.Matrix4()).copy(this.transform.matrix);
        if (part.motion === 'arms') (pose.arms ??= new THREE.Matrix4()).copy(this.transform.matrix);
        part.mesh.setMatrixAt(index, this.transform.matrix);
        part.mesh.setColorAt(index,tint);
      }
      if((attackPhase === 'warning' || attackPhase === 'striking') && !isTentacleSquid(food.species) && warningCount<CAPACITY) {
        this.transform.position.copy(pose.position); this.transform.position.y -= food.kind === 'crab' ? 0 : food.size*.65;
        this.transform.rotation.set(0,0,0); this.transform.scale.setScalar(food.size*(1.65+Math.sin(time*5)*.05)); this.transform.updateMatrix();
        this.warningRings.setMatrixAt(warningCount,this.transform.matrix); this.warningRings.setColorAt(warningCount,new THREE.Color(attackPhase==='striking'?'#f18473':'#f5cc7d')); warningCount++;
      }
    }
    this.warningRings.count=warningCount; this.warningRings.instanceMatrix.needsUpdate=true; if(this.warningRings.instanceColor)this.warningRings.instanceColor.needsUpdate=true;
    for(const part of this.meatParts){part.count=meatCount;part.instanceMatrix.needsUpdate=true;if(part.instanceColor)part.instanceColor.needsUpdate=true;}
    for (const [id] of this.poses) if (!ids.has(id)) this.poses.delete(id);
    this.motion.retain(ids);
    this.whaleSharks.retain(new Set(foods.filter(food=>food.kind!=='meat'&&food.species==='whale-shark'&&ids.has(food.id)).map(food=>food.id)));
    for (const batch of this.batches.values()) for (const part of batch.parts) { part.mesh.count = batch.count; part.mesh.instanceMatrix.needsUpdate = true; if(part.mesh.instanceColor)part.mesh.instanceColor.needsUpdate=true; }
    this.tentacles.update(visibleFoods,this.poses,time,snapshotOffset);
  }

  private part(batch: Batch, geometry: THREE.BufferGeometry, color: string, options: { opacity?: number; emissive?: string; intensity?: number; motion?: Motion; phase?: number; pivot?: THREE.Vector3 } = {}): void {
    const key = `${color}:${options.opacity ?? 1}:${options.emissive ?? '#000000'}:${options.intensity ?? 0}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness: .55, metalness: .06, transparent: (options.opacity ?? 1) < 1, opacity: options.opacity ?? 1, depthWrite: (options.opacity ?? 1) >= 1, emissive: options.emissive ?? '#000000', emissiveIntensity: options.intensity ?? 0, side: THREE.DoubleSide });
      this.materials.set(key, material);
    }
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.count = 0;
    this.parent.add(mesh); batch.parts.push({ mesh, motion: options.motion, phase:options.phase, pivot:options.pivot });
  }

  private eyes(batch: Batch, x: number, y: number, z: number, size: number): void {
    this.part(batch, merge([-1, 1].map(side => sphere(x, y, side * z, size * 1.4, size * 1.4, size * .6))), '#dce9d6');
    this.part(batch, merge([-1, 1].map(side => sphere(x + size * .2, y, side * (z + size * .5), size, size, size * .4))), '#112b36');
  }

  private createSpecies(species: Species): Batch {
    const batch: Batch = { species, parts: [], count: 0, groundClearance: 0 };
    const distinctive=expandedSpeciesParts(species.id,species.color)??(species.kind==='whale'?whaleParts(species.id,species.color):species.id==='giant-squid'?giantSquidParts(species.color):distinctSpeciesParts(species.id,species.color));
    if(distinctive) {for(const definition of distinctive)this.part(batch,definition.geometry,definition.color,definition);}
    else if (species.kind === 'fish') this.fish(batch);
    else if (species.kind === 'shrimp') this.shrimp(batch);
    else if (species.kind === 'starfish') this.star(batch);
    else if (species.kind === 'pufferfish') this.puffer(batch);
    else if (species.kind === 'jellyfish') this.jelly(batch);
    else if (species.kind === 'crab') this.crab(batch);
    else if (species.kind === 'octopus') this.octopus(batch);
    else this.squid(batch);
    if(species.benthic) {
      let lowest=0;
      for(const part of batch.parts){part.mesh.geometry.computeBoundingBox();lowest=Math.min(lowest,part.mesh.geometry.boundingBox!.min.y);}
      batch.groundClearance=Math.max(species.kind==='ray'?.2:0,-lowest+.015);
    }
    return batch;
  }

  private fish(batch: Batch): void {
    const id=batch.species.id,lantern=id==='lanternfish',slender=['anchovy','cleaner-wrasse','dragonfish'].includes(id);
    const disc=['blue-tang','butterflyfish'].includes(id),mahi=id==='mahi-mahi';
    const h=disc?.7:slender?.27:mahi?.55:.45,width=disc?.24:slender?.24:.37;
    const dorsal=fin([[-.57,h*.7],[-.3,h+.29],[.34,h*.7]]);
    const body=sphere(0,0,0,1.02,h,width);
    this.part(batch,merge([body,dorsal,...(mahi?[sphere(.58,.12,0,.39,.45,.31)]:[])]),batch.species.color);
    this.part(batch,fin([[-.8,0],[-1.66,.64],[-1.37,0],[-1.66,-.64]],.07),id==='blue-tang'?'#ecd25e':batch.species.color,{motion:'swim-tail',pivot:new THREE.Vector3(-.8,0,0)});
    this.part(batch,merge([-1,1].map(side=>sphere(-.04,-.03,side*width*.9,.83,.052,.025))),lantern?'#83b6cb':'#c4dcd8',{opacity:.78});
    this.eyes(batch,.7,h*.32,width*.9,lantern?.14:.09);
    if(['swordfish','bluefin-tuna','mahi-mahi'].includes(id)) {
      this.part(batch,sphere(.87,-.16,0,.2,.045,.17),'#263b45');
      this.part(batch,sphere(.86,-.2,0,.23,.05,.18),'#baccc5',{motion:'predator-jaw',pivot:new THREE.Vector3(.65,-.15,0)});
    }
    if(id==='clownfish') {
      this.part(batch,merge([-.54,.05,.6].flatMap(x=>[-1,1].map(side=>sphere(x,0,side*width*.85,.065,h*.84,.065)))),'#fff0d1');
    } else if(id==='blue-tang') {
      this.part(batch,merge([-1,1].map(side=>sphere(-.18,.16,side*width*.95,.56,.24,.035))),'#263854');
    } else if(id==='butterflyfish') {
      this.part(batch,merge([-1,1].flatMap(side=>[sphere(.61,.12,side*width*.9,.055,.44,.04),sphere(-.42,.26,side*width*.96,.12,.13,.03)])),'#33444b');
    } else if(id==='cleaner-wrasse') {
      this.part(batch,merge([-1,1].map(side=>sphere(0,.04,side*width*.94,.95,.09,.025))),'#30344d');
    } else if(id==='parrotfish') {
      this.part(batch,merge([-1,1].map(side=>sphere(.32,.09,side*width*.94,.48,.15,.035))),'#d18bb2');
      this.part(batch,sphere(.99,-.06,0,.12,.11,.18),'#e8ddbb');
    } else if(id==='swordfish') {
      this.part(batch,new THREE.ConeGeometry(.075,.92,5).rotateZ(-Math.PI/2).translate(1.4,.025,0),'#9cbdc6');
    } else if(id==='bluefin-tuna'||mahi) {
      const marks:THREE.BufferGeometry[]=[];
      for(const side of [-1,1])for(let i=0;i<6;i++)marks.push(sphere(-.65+i*.22,.12,side*width*.92,.035,.11,.022));
      this.part(batch,merge(marks),mahi?'#609fc0':'#7996b4');
    }
    if(['viperfish','fangtooth','dragonfish'].includes(id)) {
      this.part(batch,sphere(.83,-.09,0,.22,.16,width*.75),'#29303c');
      const teeth:THREE.BufferGeometry[]=[];
      for(const side of [-1,1])for(let i=0;i<4;i++)teeth.push(new THREE.ConeGeometry(.023,id==='fangtooth'?.24:.17,4).rotateZ(Math.PI).translate(.69+i*.065,-.03,side*width*.61));
      this.part(batch,merge(teeth),'#d8ddcc');
      if(id==='dragonfish') {
        this.part(batch,curve([[.86,-.14,0],[1.02,-.62,0],[1.25,-.57,0]],.017),'#6d7389');
      }
    }
  }

  private shrimp(batch: Batch): void {
    const deep = batch.species.id === 'deep-shrimp', krill = batch.species.id === 'krill';
    // Reuse the original three batches for head, flexing abdomen and dark eyes.
    const parts: THREE.BufferGeometry[] = [], tail: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const a = i * .3;
      (i < 4 ? parts : tail).push(sphere(Math.cos(a) * .65, Math.sin(a) * .45, 0, .23 - i * .012, .22, .2));
    }
    tail.push(fin([[-.31, .42], [-.95, .77], [-.77, .2]], .14));
    for (const side of [-1, 1]) {
      parts.push(curve([[.65, .05, side * .08], [1.08, .36, side * .2], [deep ? 2.2 : 1.65, .52, side * .33]], .025));
      for (let i = 0; i < 4; i++) parts.push(curve([[.4 - i * .2, .2, side * .1], [.3 - i * .2, -.2, side * .27], [.45 - i * .2, -.32, side * .3]], .025));
    }
    this.part(batch, merge(parts), batch.species.color, { opacity: krill ? .8 : 1 });
    this.part(batch, merge(tail), batch.species.color, { opacity: krill ? .8 : 1, motion: 'shrimp-tail', pivot: new THREE.Vector3(.32,.39,0) });
    this.part(batch, merge([-1, 1].map(side => sphere(.72, .18, side * .2, .083, .083, .045))), '#112b36');
  }

  private star(batch: Batch): void {
    const points = Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .54 : 1; return [Math.cos(a) * r, Math.sin(a) * r]; });
    const body = fin(points, .16); body.rotateX(-Math.PI / 2);
    this.part(batch, body, batch.species.color);
    const bumps: THREE.BufferGeometry[] = [];
    for (let arm = 0; arm < 5; arm++) for (let j = 1; j < 5; j++) { const a = Math.PI / 2 + arm * Math.PI * 2 / 5; bumps.push(sphere(Math.cos(a) * j * .18, .1, -Math.sin(a) * j * .18, .04, .025, .04)); }
    this.part(batch, merge(bumps), '#f2d3ab');
  }

  private puffer(batch: Batch): void {
    this.part(batch, sphere(0, 0, 0, 1, .83, .79), batch.species.color);
    this.part(batch,fin([[-.8, 0], [-1.48, .32], [-1.48, -.32]], .1),batch.species.color,{motion:'swim-tail',pivot:new THREE.Vector3(-.8,0,0)});
    this.part(batch, sphere(.1, -.3, 0, .82, .43, .68), '#efdf9f');
    const spots: THREE.BufferGeometry[] = [], spines: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 26; i++) {
      const a = i * 2.39996, y = 1 - (i + .5) / 26 * 2, r = Math.sqrt(1 - y * y);
      const normal = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
      const point = normal.clone().multiply(new THREE.Vector3(.99, .83, .79));
      spots.push(sphere(point.x, point.y, point.z, .09, .075, .085));
      if (i % 2 === 0) {
        const spine = new THREE.ConeGeometry(.035, .15, 4); spine.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)); spine.translate(point.x + normal.x * .05, point.y + normal.y * .05, point.z + normal.z * .05); spines.push(spine);
      }
    }
    this.part(batch, merge(spots), '#675732'); this.part(batch, merge(spines), '#e5ce87'); this.eyes(batch, .68, .25, .53, .14);
  }

  private jelly(batch: Batch): void {
    const bell = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * .55).scale(1, .58, 1);
    this.part(batch, bell, batch.species.color, { opacity: .4, motion: 'bell' });
    const organs = Array.from({ length: 4 }, (_, i) => { const a = i * Math.PI / 2; return new THREE.TorusGeometry(.18, .045, 6, 12, Math.PI * 1.6).rotateX(Math.PI / 2).translate(Math.cos(a) * .27, .12, Math.sin(a) * .27); });
    this.part(batch, merge(organs), '#bda3d2', { opacity: .8, motion: 'bell' });
    const arms: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; arms.push(curve([[Math.cos(a) * .8, -.05, Math.sin(a) * .8], [Math.cos(a + .15) * .75, -.55, Math.sin(a + .15) * .75], [Math.cos(a + .3) * .65, -1.35 - i % 3 * .15, Math.sin(a + .3) * .65]], .022)); }
    this.part(batch, merge(arms), '#c2cfe3', { opacity: .65, motion: 'arms' });
  }

  private crab(batch: Batch): void {
    const shell = sphere(0,.39,0,.68,.32,.86);
    const body: THREE.BufferGeometry[] = [shell];
    for(const side of [-1,1]) {
      body.push(curve([[.35,.35,side*.5],[.8,.42,side*.79],[1.12,.4,side*.73]],.105));
      body.push(sphere(1.15,.4,side*.73,.26,.15,.2));
      body.push(curve([[1.2,.4,side*.65],[1.5,.4,side*.6],[1.65,.4,side*.65]],.07));
      this.part(batch,curve([[1.2,.4,side*.78],[1.48,.41,side*.89],[1.65,.4,side*.65]],.075),batch.species.color,{motion:side<0?'claw-left':'claw-right',pivot:new THREE.Vector3(1.2,.4,side*.78)});
      for(let i=0;i<4;i++) {
        const x=.28-i*.25,z=side*.64;
        this.part(batch,curve([[x,.35,z],[x-.1,.4,side*(1.05+i*.05)],[x-.35,.01,side*(1.35+i*.06)]],.055),batch.species.color,{motion:'crab-leg',phase:i*Math.PI+side});
      }
      body.push(curve([[.48,.5,side*.31],[.58,.75,side*.34]],.05));
    }
    this.part(batch,merge(body),batch.species.color);
    this.part(batch,merge([-1,1].map(side=>sphere(.59,.76,side*.34,.09,.09,.09))),'#1d2e2c');
    this.part(batch,sphere(.04,.57,0,.52,.13,.66),'#c58e65');
  }

  private octopus(batch: Batch): void {
    this.part(batch,merge([sphere(-.13,.74,0,.64,.82,.59),sphere(.3,.32,0,.48,.37,.51)]),batch.species.color);
    this.eyes(batch,.4,.58,.46,.14);
    for(let i=0;i<8;i++) {
      const a=i/8*Math.PI*2;
      const points=[[Math.cos(a)*.25,.25,Math.sin(a)*.25],[Math.cos(a)*.78,.1,Math.sin(a)*.78],[Math.cos(a+.15)*1.28,.06,Math.sin(a+.15)*1.28],[Math.cos(a+.45)*1.58,.14,Math.sin(a+.45)*1.58]];
      this.part(batch,curve(points,.09),batch.species.color,{motion:'octopus-arm',phase:i*.85});
      const suckers=[1,2,3].map(j=>sphere(Math.cos(a+.1)*(.45+j*.24),.05,Math.sin(a+.1)*(.45+j*.24),.045,.025,.045));
      this.part(batch,merge(suckers),'#e4b496',{motion:'octopus-arm',phase:i*.85});
    }
    const spots=Array.from({length:8},(_,i)=>{const a=i/8*Math.PI*2;return sphere(-.13+Math.cos(a)*.53,.9,Math.sin(a)*.49,.065,.04,.055);});
    this.part(batch,merge(spots),'#ce9b80');
  }

  private squid(batch: Batch): void {
    const bigfin = batch.species.id === 'bigfin-squid', vampire = batch.species.id === 'vampire-squid', glass = batch.species.id === 'glass-squid';
    this.part(batch, sphere(-.3, 0, 0, bigfin ? 1.15 : 1.05, .42, .42), batch.species.color, { opacity: glass ? .45 : .95 });
    this.part(batch, sphere(.6, -.03, 0, .37, .32, .35), batch.species.color, { opacity: glass ? .55 : 1 });
    this.eyes(batch, .65, .05, .3, bigfin ? .13 : .17);
    for (const side of [-1, 1]) {
      const wing = fin([[-1.1, 0], [-.25, bigfin ? 1.32 : .84], [.17, bigfin ? .94 : .54], [.18, 0]], .045); wing.rotateX(Math.PI / 2); wing.scale(1, 1, side);
      this.part(batch, wing, batch.species.color, { opacity: glass ? .48 : .85, motion: side < 0 ? 'left-fin' : 'right-fin' });
    }
    const arms: THREE.BufferGeometry[] = [];
    for (let i = 0; i < (bigfin ? 10 : 8); i++) {
      const a = i / (bigfin ? 10 : 8) * Math.PI * 2, spread = vampire ? .95 : .32, length = bigfin ? 4.4 + i % 3 * .3 : vampire ? 1.45 : 1.4 + i % 2 * .55;
      arms.push(curve([[.73, Math.cos(a) * .18, Math.sin(a) * .18], [1.3, Math.cos(a) * spread, Math.sin(a) * spread], [1.3 + length * .4, Math.cos(a) * spread - (bigfin ? .7 : 0), Math.sin(a) * spread], [1.3 + length * .6, -length * (bigfin ? .65 : .15) + Math.cos(a) * spread, Math.sin(a + .15) * spread]], bigfin ? .017 : .035));
    }
    this.part(batch, merge(arms), batch.species.color, { opacity: glass ? .7 : 1, motion: 'arms' });
    if (vampire) {
      const cape = new THREE.ConeGeometry(1, 1.3, 8, 1, true).rotateZ(Math.PI / 2).translate(1.3, 0, 0);
      this.part(batch, cape, '#934860', { opacity: .72, motion: 'arms' });
    }
  }
}
