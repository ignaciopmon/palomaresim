import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Euler, Vector3 } from 'three';
import { vehicleContact } from '../src/vehicle-contact.js';
import { filtrarAparcados } from '../src/traffic.js';
import { makeCar, CAR_KINDS } from '../src/models.js';
import { plateText } from '../src/vehicle-atlas.js';
import { packSigns, storefront, baysOf, lettering, hasShopLabel, numberOnWall } from '../src/storefronts.js';
import { CABALLO, completeParks, parkEquipment } from '../src/parks.js';
import { pointInPoly } from '../src/collide.js';
import { makeSolids } from '../src/systems/npc.js';
import { newAnim, poseLoco, poseSit, overlayTalk, lookFromOpts, writeBones, TEXW } from '../src/people.js';

test('La selección de coches respeta las sombras, los giros y los índices de física',()=>{
  const layer={sel:[2,0,1],live:[],det:1,radius:3};
  const src=new Float32Array(48);
  src[12]=-8;src[28]=10;src[44]=-2;
  const cam={intersectsSphere:s=>s.center.x+s.radius>0};
  const sol={intersectsSphere:s=>s.center.x<0};
  assert.ok(filtrarAparcados(layer,src,cam,null));
  assert.deepEqual(layer.live,[2,1]);
  assert.ok(!filtrarAparcados(layer,src,cam,null));
  assert.ok(filtrarAparcados(layer,src,cam,sol));
  assert.deepEqual(layer.live,[2,0,1]);
  layer.det=0;
  assert.ok(filtrarAparcados(layer,src,cam,sol));
  assert.deepEqual(layer.live,[2,1]);
  assert.ok(filtrarAparcados(layer,src,sol,null));
  assert.deepEqual(layer.live,[2,0]);
  src[44]=5;
  assert.ok(filtrarAparcados(layer,src,sol,null));
  assert.deepEqual(layer.live,[0]);
  assert.deepEqual(layer.sel,[2,0,1]);
});

test('La distribución del atlas conserva todas las fichas y separa los toldos de la luz nocturna',()=>{
  const panels=Array.from({length:160},(_,i)=>({key:i,ratio:1+i%11,pixels:i%6?80:180,lit:i%3===0}));
  const {rects,split}=packSigns(panels);
  assert.equal(new Set(rects.map(r=>r.key)).size,panels.length);
  for (const [i,r] of rects.entries()) {
    assert.ok(r.x>=4 && r.y>=4 && r.x+r.w+4<=2048 && r.y+r.h+4<=1792);
    assert.ok(r.lit ? r.y+r.h<split : r.y>split);
    for(const s of rects.slice(i+1))
      assert.ok(s.x>=r.x+r.w+8 || s.y>=r.y+r.h+8);
  }
  assert.equal(packSigns(panels.filter(r=>!r.lit)).split,0);
});

test('El frente de cada local respeta los huecos documentados y la supresión de carteles',()=>{
  assert.equal(hasShopLabel('s/n',{shop:'Local',sign:''}),false);
  assert.equal(hasShopLabel('s/n',{shop:'Local',missing:true}),false);
  const c=baysOf(storefront('0748814QB6304N'));
  assert.deepEqual(c.map(b=>b.kind),['bars','bars']);
  assert.ok(c[0].center+c[0].width/2 < .37 && c[1].center-c[1].width/2 > .63);
  assert.deepEqual(baysOf(storefront('0749526QB6304N')).map(b=>b.kind),['wood','bars','metal']);
  const st={text:s=>s,sub:()=> 'DE PELÍCULA'};
  const a=lettering('0748814QB6304N','Casa Foncu',st);
  assert.equal(a.text,'Casa Foncu'); assert.equal(a.icon,'wine'); assert.equal(a.sub,'DE PELÍCULA');
  assert.equal(lettering('0645601QB6304N','CORREOS',{text:s=>s}).text,'CORREOS');
});

test('El azulejo del número deja libres el cristal y los marcos',()=>{
  for (const id of ['0749521QB6304N','0749526QB6304N','0748814QB6304N','0543305QB6304S','0748808QB6304N','0649337QB6304N','0646703QB6304N','0749525QB6304N']) {
    const front=storefront(id);
    for (let j=0;j<=100;j++) {
      const u=numberOnWall(front,j/100,9);
      assert.ok(u>.01 && u<.99);
      for (const bay of baysOf(front)) assert.ok((Math.abs(u-bay.center)-bay.width/2)*9>.179);
      assert.equal(numberOnWall(front,u,9),u);
    }
  }
});

test('El Caballo conserva el lindero de la vivienda y la zona de juegos despejada',()=>{
  const town=JSON.parse(readFileSync(new URL('../public/data/town.json',import.meta.url)));
  completeParks(town);
  completeParks(town);
  const parks=town.areas.filter(a=>a.parcel===CABALLO);
  assert.equal(parks.length,1);
  assert.equal(pointInPoly(-982.5,-39.55,parks[0].p),false);
  assert.equal(pointInPoly(-978.29,-69.42,parks[0].p),true);
  assert.equal(parkEquipment(-977,-70),true);
  assert.equal(parkEquipment(-983.75,-65),false);
});

test('Cada matrícula sigue el formato local y las cuatro llantas miran hacia fuera en cada coche',()=>{
  const ids=new Set(Array.from({length:40},(_,i)=>plateText(i)));
  assert.equal(ids.size,40);
  for(const id of ids) assert.match(id,/^\d{4} [BCDFGHJKLMNPRSTVWXYZ]{3}$/);
  for(const kind of Object.keys(CAR_KINDS)) for(const detail of [0,1,2]) {
    const car=makeCar(0x235378,{kind,detail});
    assert.equal(car.userData.wheels.length,4);
    for(const {pivot,spin} of car.userData.wheels) {
      const rim=spin.getObjectByName('rim').geometry;
      const {uv,position:p}=rim.attributes;
      let area=0;
      for(let j=0;j<rim.index.count;j+=3){
        const [a,b,c]=[0,1,2].map(k=>new Vector3().fromBufferAttribute(p,rim.index.getX(j+k)));
        area+=b.sub(a).cross(c.sub(a)).x;
      }
      assert.ok(pivot.position.x*area>0,kind+' LOD '+detail);
      for(let i=0;i<uv.count;i++) assert.ok(uv.getY(i)>.75 && uv.getY(i)<1);
    }
    car.traverse(o=>{
      if(!o.isMesh || o.material!==car.userData.mats.plate) return;
      const uv=o.geometry.attributes.uv;
      assert.ok(uv && uv.array.every(Number.isFinite));
    });
  }
});

test('Las ruedas apoyan en la rasante con pendientes cruzadas y ejes asimétricos',()=>{
  const place={};
  for (const spec of [...Object.values(CAR_KINDS),{fz:3.3,rz:-2.7,track:2.04}]) {
    for (const h of [0,.5,Math.PI/2,Math.PI,4.2]) for (const bank of [-.11,0,.07]) {
      let n=0;
      const plane=(x,z)=>55+bank*x-.06*z;
      vehicleContact(place,(x,z)=>{n++;return plane(x,z);},10,-31,h,spec);
      assert.equal(n,4);
      const rot=new Euler(place.pitch,-h,place.roll,'YXZ');
      for (const axle of [spec.fz,spec.rz]) for (const s of [-1,1]) {
        const p=new Vector3(s*spec.track/2,0,-axle).applyEuler(rot);
        assert.ok(Math.abs(place.y+p.y-plane(10+p.x,-31+p.z))<1e-8);
      }
    }
  }
  vehicleContact(place,(x,z)=>x+z,0,0,0,{fz:.66,rz:-.6,track:0});
  assert.equal(place.roll,0);
  assert.ok(Math.abs(place.y)<1e-8);
});

test('Los párpados y los labios se animan con la pose sin cambiar las matrices del cuerpo',()=>{
  const look=lookFromOpts(), a=newAnim(7), b=newAnim(12), data=new Float32Array(2*TEXW*4);
  const R=[1,0,0,0,1,0,0,0,1];
  let closed=0, open=0, independent=0, speaking=0;
  for(let i=0;i<360;i++) {
    poseLoco(a,a.tgt,1/60,1.3,look); poseSit(b,b.tgt,1/60,look);
    overlayTalk(b,b.tgt,1/60,1,true);
    writeBones(data,0,R,0,0,0,a.tgt,look);
    writeBones(data,1,R,0,0,0,b.tgt,look);
    const eyelid=data[282];
    if(eyelid>.95)closed++; if(eyelid===0)open++;
    if(eyelid!==data[TEXW*4+282])independent++;
    if(data[TEXW*4+283]>.5)speaking++;
    assert.equal(data[283],0);
  }
  assert.ok(data.every(Number.isFinite));
  assert.ok(closed>0 && open>300 && independent>0 && speaking>0);
});

test('La huella del vehículo cuenta una vez cada muestra aunque se solapen edificios y celdas',()=>{
  const square=(x,z,r)=>[[x-r,z-r],[x+r,z-r],[x+r,z+r],[x-r,z+r]];
  const parts=[{p:square(16,-16,8),f:2},{p:square(17,-15,6),f:1}];
  const solids=makeSolids({buildings:[{parts}],areas:[{k:'fountain',p:square(0,0,.2)}]});
  for(const angle of [0,.45,Math.PI/2,2.4,-1.7]) {
    assert.equal(solids.box(16,-16,angle,2.5,1.1),13);
    assert.equal(solids.box(32,-16,angle,2.5,1.1),0);
    // Cuatro vértices de la fuente y el punto central del vehículo.
    assert.equal(solids.box(0,0,angle,2.5,1.1),5);
  }
  // Orientado al norte solo toca la fila de cinco muestras del costado derecho.
  assert.equal(solids.box(7.5,-16,0,2.5,1.1),5);
  assert.equal(solids.box(7.5,-16,Math.PI/2,2.5,1.1),5);
});
