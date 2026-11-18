import * as THREE from 'three';
import type { Hazard } from '../shared/types';

export type SurfacePersonModel={group:THREE.Group;arms:THREE.Group[];legs:THREE.Mesh[]};
export type FishingBoatModel={group:THREE.Group;person:THREE.Group;arms:THREE.Group[];rod:THREE.Group;tip:THREE.Object3D};
const material=(color:string|number,roughness=.68,extra:THREE.MeshStandardMaterialParameters={})=>new THREE.MeshStandardMaterial({color,roughness,metalness:.03,...extra});
function mesh(geometry:THREE.BufferGeometry,material:THREE.Material,parent:THREE.Object3D,x=0,y=0,z=0):THREE.Mesh {
  const object=new THREE.Mesh(geometry,material);object.position.set(x,y,z);parent.add(object);return object;
}

/** The root is the chest centre shared by seated crew and airborne/swimming castaways. */
export function createFishingPerson(kind:Hazard['kind']='hook'):SurfacePersonModel {
  const group=new THREE.Group(),person=new THREE.Group();person.position.y=-41;group.add(person);
    const skin = material('#d6a37c', .85), shirt = material(kind === 'hook' ? '#d5b26e' : '#aa8b8e', .85), pants = material('#365465', .9);
    const legs: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      legs.push(mesh(new THREE.CylinderGeometry(4.2, 3.5, 22, 7), pants, person, 0, 13, side * 6));
      mesh(new THREE.BoxGeometry(10, 4.5, 8), material('#354043'), person, 3, 3, side * 6);
    }
    mesh(new THREE.BoxGeometry(14, 8, 19), pants, person, 0, 25, 0);
    mesh(new THREE.CylinderGeometry(9, 8.5, 24, 8), shirt, person, 0, 41, 0);
    mesh(new THREE.CylinderGeometry(3.5, 3.5, 6, 7), skin, person, 0, 55, 0);
    mesh(new THREE.SphereGeometry(8, 12, 10), skin, person, 0, 64, 0);
    mesh(new THREE.SphereGeometry(2.4, 8, 6), skin, person, 7, 63, 0);
    const hair = mesh(new THREE.SphereGeometry(8.2, 10, 8, 0, Math.PI * 2, 0, Math.PI * .5), material('#5e4c38'), person, 0, 64, 0); hair.rotation.z = -.12;
    mesh(new THREE.CylinderGeometry(14, 14, 2, 14), material('#e6cd91', .85), person, 0, 70.5, 0);
    mesh(new THREE.CylinderGeometry(7.5, 9, 7, 12), material('#d5ba7d', .85), person, 0, 74, 0);
    mesh(new THREE.CylinderGeometry(8.5, 8.5, 1.8, 12), material('#777354'), person, 0, 72, 0);
    for (const side of [-1, 1]) mesh(new THREE.SphereGeometry(.8, 6, 5), material('#303a39'), person, 6.6, 66, side * 3.5);
    const arms: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(1, 48, side * 8); person.add(arm); arms.push(arm);
      const sleeve = mesh(new THREE.CylinderGeometry(4, 4.5, 12, 7), shirt, arm, 5, 0, 0); sleeve.rotation.z = Math.PI / 2;
      const forearm = mesh(new THREE.CylinderGeometry(2.7, 3, 14, 7), skin, arm, 17, -1, 0); forearm.rotation.z = Math.PI / 2;
      mesh(new THREE.SphereGeometry(3.5, 8, 6), skin, arm, 24, -1, 0);
    }
  return {group,arms,legs};
}

export function createFishingBoat(kind:Hazard['kind']):FishingBoatModel {
    const group = new THREE.Group();
    const hullShape = new THREE.Shape(); hullShape.moveTo(-78, -28); hullShape.lineTo(40, -32);
    hullShape.quadraticCurveTo(76, -25, 100, 0); hullShape.quadraticCurveTo(76, 25, 40, 32);
    hullShape.lineTo(-78, 28); hullShape.closePath();
    const hullGeometry = new THREE.ExtrudeGeometry(hullShape, { depth: 29, bevelEnabled: true, bevelSize: 5, bevelThickness: 4, bevelSegments: 2, steps: 1 });
    hullGeometry.rotateX(Math.PI / 2); hullGeometry.translate(0, 12, 0);
    mesh(hullGeometry, material(kind === 'hook' ? '#b99c70' : '#ac846a', .85), group);
    mesh(new THREE.BoxGeometry(133, 5, 53), material('#dcc197', .9), group, -7, 15, 0);
    const railMaterial = material('#ebd6ae', .72);
    mesh(new THREE.BoxGeometry(122, 5, 4), railMaterial, group, -14, 25, -29);
    mesh(new THREE.BoxGeometry(122, 5, 4), railMaterial, group, -14, 25, 29);
    mesh(new THREE.BoxGeometry(5, 6, 56), railMaterial, group, -76, 25, 0);
    mesh(new THREE.BoxGeometry(11, 8, 54), material('#967751', .85), group, -48, 25, 0);
    const cooler = mesh(new THREE.BoxGeometry(21, 18, 23), material('#bec9b4', .75), group, -52, 27, -4); cooler.rotation.y = .1;
    mesh(new THREE.TorusGeometry(9, 2.6, 6, 16), material('#e4a05f'), group, -37, 25, 30);
    const human = createFishingPerson(kind), person = human.group, arms = human.arms;
    person.position.set(-7,59,0);group.add(person);
    const rod = new THREE.Group(); rod.position.set(24, -1, 0); rod.rotation.z = .3; arms[0].add(rod);
    const tip = new THREE.Object3D();
    if (kind === 'hook') {
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(35, 3, 0), new THREE.Vector3(75, 9, 0), new THREE.Vector3(92, 8, 0)]);
      mesh(new THREE.TubeGeometry(curve, 12, 1, 5, false), material('#514d3b', .6), rod);
      const grip = mesh(new THREE.CylinderGeometry(2, 2, 16, 7), material('#413d37'), rod, 5, 0, 0); grip.rotation.z = Math.PI / 2;
      const reel = mesh(new THREE.CylinderGeometry(4, 4, 4, 9), material('#a6b7b2', .3, { metalness: .55 }), rod, 11, -4, 0); reel.rotation.x = Math.PI / 2;
      tip.position.set(92, 8, 0);
    } else {
      // The net rope begins at the throwing hand rather than at an invisible rod.
      const coil = mesh(new THREE.TorusGeometry(6, 1.1, 5, 14), material('#b6a081'), rod, 0, 0, 0); coil.rotation.y = Math.PI / 2;
      tip.position.set(2, 0, 0);
    }
    rod.add(tip);
    return { group, person, arms, rod, tip };
}
