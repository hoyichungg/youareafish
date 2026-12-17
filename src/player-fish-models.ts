import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShark } from './shark-shapes';
import { smooth } from './shark-geometry';

export type PlayableFishRig = {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; angle: number;
  mouth: THREE.Mesh; body: THREE.Mesh;
};

type Point = [number, number, number];
const { PI, cos, sin, sqrt } = Math;
const shade = (color: THREE.Color, amount: number) => color.clone().multiplyScalar(amount);
const mix = (from: THREE.Color, to: THREE.Color, fraction: number) => from.clone().lerp(to, fraction);
const pearl = new THREE.Color('#fff2cd');

function pigments(species: string, accent: string) {
  const chosen = new THREE.Color(accent);
  const hsl = chosen.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  const paint = (shift: number, saturation: number, lightness: number) =>
    new THREE.Color().setHSL(hsl.h + shift, saturation, lightness, THREE.SRGBColorSpace);
  const cool = hsl.h > .15 && hsl.h < .8;
  const flank = paint(-.015, .98, cool ? .58 : .52);
  const finBase = paint(cool ? .082 : -.076, .96, .48);
  switch (species) {
    case 'mackerel':
      return { back: new THREE.Color('#113492'), flank: mix(new THREE.Color('#05cbc7'), chosen, .24),
        band: new THREE.Color('#0c2560'), fin: new THREE.Color('#065096'), edge: chosen };
    case 'barracuda':
      return { back: new THREE.Color('#08436f'), flank: mix(new THREE.Color('#85d7ed'), chosen, .25),
        band: new THREE.Color('#14384f'), fin: new THREE.Color('#12658c'), edge: chosen };
    case 'grouper':
      return { back: mix(new THREE.Color('#753e38'), finBase, .29), flank: mix(new THREE.Color('#de7950'), chosen, .54),
        band: new THREE.Color('#5c2c39'), fin: finBase, edge: chosen };
    default:
      return { back: paint(cool ? .054 : -.056, .99, .5), flank,
        band: paint(cool ? .123 : -.11, .94, .34), fin: finBase, edge: paint(cool ? -.025 : .02, 1, .57) };
  }
}
type Pigments = ReturnType<typeof pigments>;

// Profiles along the spine [x, vertical radius, lateral radius, centre height].
// The last few sections curve around the mouth anchor shared by all four rigs.
type Section = [x: number, height: number, width: number, centerY?: number];
function profile(species: string): Section[] {
  switch (species) {
    case 'mackerel': return [
      [-1.09,.016,.01],[-1,.083,.07],[-.8,.134,.12],[-.45,.28,.23],[.03,.426,.34],
      [.38,.408,.33],[.7,.305,.27],[.98,.143,.145,-.03],[1.085,.066,.068,-.054],[1.12,.002,.002,-.06],
    ];
    case 'barracuda': return [
      [-1.09,.016,.01],[-1,.075,.06],[-.8,.121,.095],[-.51,.21,.184],[.04,.29,.26],
      [.42,.283,.244],[.7,.228,.198],[.85,.145,.14,-.02],[1,.08,.095,-.048],[1.12,.002,.002,-.05],
    ];
    case 'grouper': return [
      [-1.09,.02,.02],[-1,.19,.127],[-.76,.302,.233],[-.45,.522,.414],[-.025,.706,.56],
      [.35,.752,.595,.022],[.62,.676,.534,.034],[.82,.505,.445],[.975,.316,.298,-.085],
      [1.066,.207,.183,-.114],[1.105,.106,.099,-.136],[1.12,.002,.002,-.14],
    ];
    default: return [
      [-1.09,.016,.01],[-1,.144,.112],[-.82,.219,.166],[-.53,.422,.326],[-.19,.595,.464],
      [.185,.682,.525],[.5,.661,.514],[.745,.563,.457,-.006],[.932,.402,.352,-.042],
      [1.053,.246,.221,-.072],[1.103,.117,.112,-.089],[1.12,.002,.002,-.101],
    ];
  }
}

// A centripetal spline stays smooth across the tightly spaced snout sections.
// Use the same sampled surface to seat the eyes, scales and mouth.
function sampledProfile(species: string, preview: boolean) {
  const knots = profile(species);
  const curve = new THREE.CatmullRomCurve3(knots.map(([x, h, w]) => new THREE.Vector3(x, h, w)));
  const sections = curve.getPoints(preview ? 144 : 40);
  return sections.map(({ x, y: height, z: width }, i) => {
    const t = i * (knots.length - 1) / (sections.length - 1), j = Math.floor(t);
    const centerY = THREE.MathUtils.lerp(knots[j][3] ?? 0, knots[j + 1]?.[3] ?? 0, t - j);
    return { x, height, width, centerY };
  });
}
type Profile = ReturnType<typeof sampledProfile>;

function sectionAt(sections: Profile, x: number) {
  const i = sections.findIndex(section => section.x >= x);
  if (i < 0) return sections.at(-1)!;
  if (!i) return sections[0];
  const a = sections[i - 1], b = sections[i];
  const t = (x - a.x) / (b.x - a.x);
  return {
    height: THREE.MathUtils.lerp(a.height, b.height, t),
    width: THREE.MathUtils.lerp(a.width, b.width, t),
    centerY: THREE.MathUtils.lerp(a.centerY, b.centerY, t),
  };
}

function skin(species: string, sections: Profile, colors: Pigments, preview: boolean) {
  const points: number[] = [], tints: number[] = [], indices: number[] = [];
  const rings = sections.length - 1, radial = preview ? 80 : 20;
  // Wrap the indices at the top of the back to avoid a visible lighting seam.
  for (let i = 0; i <= rings; i++) {
    const section = sections[i], x = section.x;
    const trunk = smooth((.47 - x) * 8) * smooth((x + 1.05) * 6);
    // Bend a row of vertices up to trace a crisp line along the lower jaw.
    const rise = species === 'sea-bass' ? .27 * smooth((x - .46) * 1.7) : 0;
    for (let j = 0; j < radial; j++) {
      const a = j * PI * 2 / radial;
      const theta = a - rise * sin(a);
      const h = cos(theta), y = h * section.height + section.centerY;
      points.push(x, y, sin(theta) * section.width);
      const tint = mix(colors.flank, colors.back, smooth((h - .32) / .74));
      const belly = species === 'sea-bass'
        ? smooth((-.32 - cos(a)) * 16)
        : smooth((-.075 - y / Math.max(.34, section.height) + x * .03) * 1.9);
      const bend = x + .16 * (h - .14) ** 2;
      if (species === 'mackerel') {
        const stripe = Math.max(0, cos(bend * 38 + sin(h * 9) + .35 * sin(x * 14)));
        tint.lerp(colors.band, stripe * smooth((h - .09) * 4) * trunk);
      } else if (species === 'grouper') {
        const spots = cos(bend * 24 + sin(y * 12)) * cos(y * 18 + x);
        tint.lerp(colors.band, smooth((spots - .2) * 1.8) * .9 * smooth((.71 - x) * 6));
      } else if (species === 'barracuda') {
        const bar = Math.max(0, cos((x - .12 * Math.abs(h - .14)) * 26));
        tint.lerp(colors.band, trunk * bar * smooth((.8 - Math.abs(h - .18)) * 3) * .89);
      } else {
        // Sweep the dorsal bars back with the curve of the spine.
        const bar = x + .135 * h * (2 - h) - .168;
        const width = .135 * smooth((h - .04 + x * .07) * 1.78);
        const stripe = smooth((width - Math.abs(bar - .38 * Math.round(bar / .38))) * 28);
        tint.lerp(colors.back, .8 * smooth((.18 - h) * 2));
        tint.lerp(colors.band, stripe * trunk * smooth((.34 - x) * 10) * .86);
        tint.lerp(colors.edge, .63 * smooth((h - .9) * 10) * smooth((1.12 - x) * 4));
        tint.lerp(colors.flank, smooth((x - 1) * 8));
        const cheek = ((x - .547) / .178) ** 2 + ((y + .142) / .095) ** 2;
        tint.lerp(colors.fin, .95 * Math.exp(-cheek));
      }
      tint.lerp(pearl, belly);
      // A tapered shadow and a narrow pearl rim mark the operculum.
      const cut = x - .36 + .14 * Math.max(0, cos(2.63 * h));
      const cover = smooth((.56 - Math.abs(h)) * 5);
      tint.lerp(colors.band, cover * .69 * Math.exp(-((cut / .038) ** 2)));
      tint.lerp(pearl, cover * .23 * Math.exp(-(((cut - .046) / .031) ** 2)));
      tints.push(tint.r, tint.g, tint.b);
      if (i === rings) continue;
      const u = i * radial + j, v = i * radial + (j + 1) % radial;
      indices.push(u, v, u + radial, v, v + radial, u + radial);
    }
  }
  for (let j = 1; j < radial - 1; j++) {
    const end = rings * radial;
    indices.push(0, j + 1, j, end, end + j, end + j + 1);
  }
  return geometry(points, tints, indices);
}

function geometry(points: number[], tints: number[], indices: number[], channels = 3) {
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  result.setAttribute('color', new THREE.Float32BufferAttribute(tints, channels));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

// The edge spline describes the tips of the rays. Cross-fan ridges bend
// the membrane and make its translucent edge catch the light while swimming.
function finSurface(root: [Point, Point], tips: Point[], colors: Pigments, rays: number, preview: boolean) {
  const base = new THREE.Vector3(...root[0]), end = new THREE.Vector3(...root[1]);
  const edge = new THREE.CatmullRomCurve3(tips.map(point => new THREE.Vector3(...point)));
  const points: number[] = [], tints: number[] = [], indices: number[] = [];
  const steps = preview ? 10 : 4, across = rays * (preview ? 5 : 2);
  const line = shade(colors.band, .41);
  const side = Math.sign(tips[0][2]) || 1;
  for (let i = 0; i <= across; i++) {
    const u = i / across, ray = .5 + .5 * cos(u * rays * 2 * PI);
    const tip = edge.getPoint(u);
    const origin = base.clone().lerp(end, u);
    for (let j = 0; j <= steps; j++) {
      const v = j / steps;
      const point = origin.clone().lerp(tip, v);
      point.x -= .078 * sin(v * PI) * sin(u * PI);
      point.z += side * (.074 * sin(u * PI) + .006 * ray) * sin(v * PI * .82);
      points.push(point.x, point.y, point.z);
      // A darker leading edge, swept fans of colour and a pale pinstripe
      // at the tips read even when the tail is turned away from the light.
      const edgeDistance = Math.min(1 - v, u, 1 - u);
      const tint = mix(colors.fin, colors.edge, smooth((v - .22) * 1.7) * (.54 + ray * .39));
      tint.lerp(line, (.18 + .55 * (1 - ray)) * (1 - v));
      tint.lerp(pearl, .25 * smooth((.089 - Math.abs(.132 - edgeDistance)) * 13));
      tint.lerp(line, .99 * smooth((.134 - edgeDistance) * 10));
      tints.push(tint.r, tint.g, tint.b, 1 - .08 * (1 - ray) * v);
      if (i === across || j === steps) continue;
      const k = i * (steps + 1) + j;
      indices.push(k, k + 1, k + steps + 1, k + 1, k + steps + 2, k + steps + 1);
    }
  }
  return geometry(points, tints, indices, 4);
}

function merged(parts: THREE.BufferGeometry[]) {
  const result = mergeGeometries(parts, false)!;
  parts.forEach(part => part.dispose());
  return result;
}

function mesh(parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
  const node = new THREE.Mesh(geometry, material);
  node.name = name;
  parent.add(node);
  return node;
}

/** Follow the curvature of a scale or lens instead of hovering above it. */
function spot(side: number, sample: (u: number, v: number) => THREE.Vector3, tint: THREE.Color, count: number) {
  const points: number[] = [], tints: number[] = [], indices: number[] = [];
  for (let i = 0; i <= count; i++) {
    const angle = i * side * 2 * PI / count;
    const point = i === 0 ? sample(0, 0) : sample(cos(angle), sin(angle));
    points.push(point.x, point.y, point.z + side * .003);
    tints.push(...tint.toArray());
    if (i > 0) indices.push(0, i, i % count + 1);
  }
  return geometry(points, tints, indices);
}

function face(body: THREE.Mesh, group: THREE.Group, species: string, sections: Profile, colors: Pigments, preview: boolean) {
  const pike = species === 'barracuda', mackerel = species === 'mackerel', grouper = species === 'grouper';
  const surface = (x: number, y: number, side: number) => {
    const section = sectionAt(sections, x);
    const t = (y - section.centerY) / section.height;
    return new THREE.Vector3(x, y, side * section.width * sqrt(Math.max(0, 1 - t * t)));
  };
  const sockets: THREE.BufferGeometry[] = [], details: THREE.BufferGeometry[] = [];
  const eyeX = pike ? .726 : mackerel ? .69 : grouper ? .66 : .637;
  const eyeY = pike ? .064 : mackerel ? .106 : grouper ? .185 : .161;
  const eyeSize = pike ? .098 : mackerel ? .148 : grouper ? .193 : .235;
  const ink = new THREE.Color('#0c1b38'), snow = new THREE.Color('#fffce6');
  const iris = new THREE.Color(pike || grouper ? '#ffb730' : '#1ce2eb');
  const pupil = new THREE.Color('#08122f'), reflection = new THREE.Color('#fff');

  // One curved lens per side. Nested rings let the iris look forward and
  // keep its outline continuous, even when the body stretches mid-bite.
  for (const side of [-1, 1]) {
    const cap = (dx: number, dy: number) => {
      const point = surface(eyeX + eyeSize * dx * .91, eyeY + eyeSize * dy, side);
      point.z += side * eyeSize * (.035 + .34 * (1 - dx * dx - dy * dy));
      return point;
    };
    const positions: number[] = [], eyeColors: number[] = [], indices: number[] = [];
    const count = preview ? 48 : 16;
    const ring = (radius: number, paint: THREE.Color, offset = 0, glow = 0) => {
      const base = positions.length / 3;
      for (let i = 0; i < count; i++) {
        const angle = i * side * 2 * PI / count;
        const x = cos(angle) * radius + offset, y = sin(angle) * radius + offset * .5;
        const tint = mix(paint, iris, glow * smooth(.53 - sin(angle) * .49));
        eyeColors.push(...tint.toArray());
        positions.push(...cap(x, y).toArray());
        if (base === 0) continue;
        const a = base + i, b = base + (i + 1) % count;
        indices.push(a - count, b - count, a, a, b - count, b);
      }
    };
    ring(1.065, ink);
    ring(1, ink);
    ring(.923, ink);
    ring(.906, snow);
    ring(.74, snow, .106);
    ring(.726, ink, .106);
    if (preview) ring(.676, ink, .106);
    ring(.659, ink, .106, .92);
    ring(.55, ink, .128, .87);
    ring(.535, pupil, .128);
    ring(.29, pupil, .13);
    const last = positions.length / 3;
    positions.push(...cap(.13, .065).toArray());
    eyeColors.push(...pupil.toArray());
    for (let i = 0; i < count; i++) indices.push(last - count + i, last - count + (i + 1) % count, last);
    sockets.push(geometry(positions, eyeColors, indices));
    const glint = (x: number, y: number, radius: number) =>
      sockets.push(spot(side, (u, v) => cap(x + u * radius, y + v * radius), reflection, preview ? 22 : 9));
    glint(.31, .352, .185);
    if (!preview) continue;
    glint(-.194, -.235, .083);
    glint(.015, .477, .058);
    for (let i = 0; i < 3; i++) {
      const x = .392 + i * .086, y = -.144 + sin(i * 2) * .033, r = [.02, .014, .025][i];
      details.push(spot(side, (u, v) => surface(x + u * r, y + v * r, side), pearl, 12));
    }
    if (species === 'sea-bass') {
      // Glaze follows the forehead. Split it in two where the light breaks.
      details.push(spot(side, (u, v) => surface(.699 + u * .069, .461 - u * .039 + v * .019, side), pearl, 20));
      details.push(spot(side, (u, v) => surface(.568 + u * .027, .519 - u * .009 + v * .012, side), pearl, 14));
    }
    // Small flashes on the shoulder and along the lateral line.
    for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) {
      const x = .091 - i * .183 - .063 * row;
      const y = (.54 - row * .36 + sin(x * 11) * .048) * sectionAt(sections, x).height;
      const r = .033 + .012 * cos(i * 4 + row * 3);
      const color = mix(colors.edge, pearl, .46 + sin(row + i * 3) * .26);
      details.push(spot(side, (u, v) => surface(x + u * r, y + (v * .58 + u * .27) * r, side), color, 12));
    }
  }
  mesh(body, 'eyes', merged(sockets), new THREE.MeshBasicMaterial({
    vertexColors: true, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  if (preview) mesh(body, 'flank-scales', merged(details), body.material as THREE.Material);

  // Follow the jawline without moving the bite and hook pivot at x=1.105.
  const y = sections.at(-1)!.centerY;
  const jaw = Array.from({ length: 31 }, (_, i) => {
    const t = i / 15 - 1;
    const point = surface(1.12 - .232 * t * t, y - .159 * t * t + (pike ? .14 : .218) * t ** 4, Math.sign(t));
    point.x += .003;
    return point;
  });
  const radius = pike ? .014 : mackerel ? .016 : .019;
  const curve = new THREE.CatmullRomCurve3(jaw);
  const lips = preview ? merged([
    new THREE.TubeGeometry(curve, 30, radius, 8, false),
    ...[jaw[0], jaw.at(-1)!].map(v => new THREE.SphereGeometry(radius * 1.19, 10, 6).translate(v.x, v.y, v.z)),
  ]) : new THREE.TubeGeometry(curve, 12, radius, 5, false);
  lips.translate(-1.105, -y, 0);
  const mouth = mesh(group, 'jaw', lips, new THREE.MeshBasicMaterial({ color: '#28152a', toneMapped: false }));
  mouth.position.set(1.105, y, 0);
  mouth.userData.restX = mouth.position.x;
  return mouth;
}

/** All silhouettes share the same nose and swimming envelope used by fishing and the seabed. */
export function createPlayableFish(species: string, accent: string, detail: 'swim' | 'preview' = 'swim'): PlayableFishRig {
  if (species === 'reef-shark') return createShark(species, accent, { playable: true });
  const pike = species === 'barracuda', mackerel = species === 'mackerel', grouper = species === 'grouper';
  const group = new THREE.Group(); group.name = `playable-${species}`;
  // Spend extra vertices on glints, scales and finer gradients only in the close-up.
  const preview = detail === 'preview';
  const colors = pigments(species, accent), sections = sampledProfile(species, preview);
  const fan = (root: [Point, Point], tips: Point[], rays: number) => finSurface(root, tips, colors, rays, preview);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .48, metalness: pike || mackerel ? .13 : .025 });
  const membrane = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .56, side: THREE.DoubleSide, transparent: true, forceSinglePass: true,
    emissive: colors.fin, emissiveIntensity: .075,
  });
  const body = mesh(group, 'continuous-body', skin(species, sections, colors, preview), material);
  body.userData.restScale = body.scale.clone();
  const tail = new THREE.Group(); tail.name = 'caudal-pivot'; tail.position.x = -1; group.add(tail);
  const tips: Point[] = grouper ? [
    [-.65,-.507,0],[-.818,-.452,0],[-.927,0,0],[-.82,.47,0],[-.646,.53,0],
  ] : pike || mackerel ? [
    [-.814,-.63,0],[-.752,-.48,0],[-.43,0,0],[-.751,.49,0],[-.814,.64,0],
  ] : [
    [-.523,-.49,0],[-.806,-.566,0],[-.818,-.377,0],[-.661,-.137,0],[-.604,.025,0],
    [-.721,.287,0],[-.874,.574,0],[-.805,.679,0],[-.482,.556,0],
  ];
  mesh(tail, 'caudal-fin', fan([[.092,-.086,0],[.092,.086,0]], tips, 10), membrane);
  const { height, width } = sectionAt(sections, .17);
  const dorsal = pike || mackerel ? [
    fan([[.43,height*.72,0],[-.12,height*.64,0]], [[.05,height+.302,0],[-.014,height+.31,0],[-.16,height+.11,0],[-.235,height-.021,0]], 7),
    fan([[-.324,height*.51,0],[-.82,height*.22,0]], [[-.73,height+.05,0],[-.79,height+.03,0],[-.81,height*.44,0]], 5),
  ] : [
    fan([[.522,height*.75,0],[-.812,height*.2,0]], [
      [.167,height+.194,0],[-.085,height+.299,0],[-.3,height+.299,0],[-.293,height+.176,0],
      [-.544,height+.189,0],[-.528,height+.066,0],[-.746,height+.028,0],
      [-.733,height-.089,0],[-.898,height-.163,0],[-.875,height*.39,0],
    ], 11),
  ];
  dorsal.push(fan([[-.136,-height*.68,0],[-.718,-height*.273,0]], [
    [-.514,-height-.098,0],[-.668,-height-.094,0],[-.849,-height*.531,0],
  ], 7));
  mesh(group, 'dorsal-and-anal-fins', merged(dorsal), membrane);
  const fins: THREE.Group[] = [];
  for (const side of [-1,1]) {
    const pivot = new THREE.Group();
    pivot.position.set(.242, -height * .157, side * width * .939);
    const spread = (pike || mackerel) ? .66 : 1;
    const blade = fan([[-.01,.055,-side*.04],[.012,-.055,-side*.04]], [
      [-.394,.032,side*.221],[-.565,-.015,side*.241],[-.522,-.142,side*.268],
      [-.407,-.237,side*.245],[-.254,-.265,side*.173],
    ], 6);
    blade.scale(spread, spread, spread);
    mesh(pivot, 'pectoral-fin', blade, membrane);
    group.add(pivot); fins.push(pivot);
  }
  const mouth = face(body, group, species, sections, colors, preview);
  return { group, tail, fins, angle: 0, mouth, body };
}
