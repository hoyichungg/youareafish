import * as THREE from 'three';

// Shared by the ocean and the species viewer, including the angler silhouette.
function material(color: string | number, roughness = .68, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness: .03, ...extra });
  }

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh {
    const result = new THREE.Mesh(geometry, material);
    result.position.set(x, y, z); parent.add(result); return result;
  }

function fin(points: [number, number][], thickness: number, material: THREE.Material): THREE.Mesh {
    const shape = new THREE.Shape(); shape.moveTo(...points[0]);
    for (const point of points.slice(1)) shape.lineTo(...point);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: .035, bevelThickness: .025 });
    geometry.translate(0, 0, -thickness / 2);
    return new THREE.Mesh(geometry, material);
  }

export function createBasicFish(color: string, predator = false, angler = false) {
    const group = new THREE.Group();
    const main = material(color, .47);
    const lightColor = new THREE.Color(color).lerp(new THREE.Color('#fff0c5'), .3);
    const lighter = material(lightColor.getHex(), .54);
    const dark = material(new THREE.Color(color).multiplyScalar(.72).getHex(), .56);
    const body = mesh(new THREE.SphereGeometry(1, 24, 16), main, group);
    body.scale.set(predator ? 1.7 : 1.15, angler ? .88 : predator ? .58 : .73, predator ? .55 : .57);
    const belly = mesh(new THREE.SphereGeometry(1, 16, 10), lighter, group, .08, -.22, .015);
    belly.scale.set(predator ? 1.37 : .92, .44, predator ? .47 : .53);
    const tail = new THREE.Group(); tail.position.x = predator ? -1.4 : -1; group.add(tail);
    const tailFin = fin([[.12, 0], [-.9, .77], [-.66, 0], [-.9, -.7]], .12, dark); tail.add(tailFin);
    const tailRidge = fin([[.1, 0], [-.76, .53], [-.6, 0], [-.76, -.51]], .13, main); tail.add(tailRidge);
    const dorsal = fin(predator ? [[-.75, .34], [-.12, 1.36], [.45, .46]] : [[-.69, .42], [-.24, 1.02], [.46, .59]], .1, dark);
    group.add(dorsal);
    const fins: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const finGroup = new THREE.Group(); finGroup.position.set(.02, -.18, side * .48);
      const sideFin = fin([[.2, .12], [-.65, -.57], [-.46, .08]], .07, lighter);
      sideFin.rotation.y = side * .7; finGroup.add(sideFin); group.add(finGroup); fins.push(finGroup);
      const eyeX = predator ? 1.16 : .68;
      const eyeY = predator ? .11 : .2;
      const eyeZ = side * (predator ? .4 : .49);
      const eye = mesh(new THREE.SphereGeometry(1, 16, 12), material('#f8f2de', .3), group, eyeX, eyeY, eyeZ);
      eye.scale.set(predator ? .13 : .2, predator ? .13 : .23, .115);
      const iris = mesh(new THREE.SphereGeometry(1, 12, 10), material('#142d34', .16), group, eyeX + .035, eyeY, eyeZ + side * .09);
      iris.scale.set(predator ? .072 : .115, predator ? .072 : .135, .055);
      mesh(new THREE.SphereGeometry(.035, 8, 6), material('#ffffff', .1), group, eyeX + .065, eyeY + .055, eyeZ + side * .13);
      if (predator) {
        for (let i = 0; i < 3; i++) {
          const gill = mesh(new THREE.BoxGeometry(.035, .26, .025), dark, group, .52 - i * .14, -.01, side * .5);
          gill.rotation.z = -.15;
        }
      } else {
        const cheek = mesh(new THREE.SphereGeometry(1, 10, 8), material('#e99b7d', .8, { transparent: true, opacity: .45 }), group, .61, -.12, side * .535);
        cheek.scale.set(.17, .09, .035);
      }
    }
    const lips = mesh(new THREE.TorusGeometry(predator ? .17 : .075, .022, 6, 12, Math.PI), dark, group, predator ? 1.61 : 1.105, -.1, .035);
    lips.rotation.y = Math.PI / 2; lips.rotation.z = Math.PI;
    if (angler) {
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(.1, .75, 0), new THREE.Vector3(.5, 1.7, 0), new THREE.Vector3(1.2, 1.6, 0), new THREE.Vector3(1.25, .95, 0)]);
      mesh(new THREE.TubeGeometry(curve, 12, .035, 5, false), dark, group);
    }
    return { group, tail, fins, angle: 0, mouth: lips, body };
  }
