import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { casas, alzados, matchCasa, cubiertaCasa, puertasPatio } from '../src/casas.js';
import { comercios, ubicacionLocal, escalerasArriaga, lateralEscalera } from '../src/comercios.js';
import { testeros } from '../src/tapias.js';
import { dimensionesCasa, distribuirAlzados, extenderBordes, relieveCasa } from '../src/casas-material.js';

const read = k => JSON.parse(readFileSync(new URL('../public/data/'+k+'.json',import.meta.url)));
const town=read('town');

test('el atlas conserva las fachadas y prolonga cuatro píxeles cada borde sin invadir al vecino',()=>{
  const W=23,H=12;
  const buffer=new Uint32Array(W*H);
  const rects=[{x:4,y:4,w:2,h:4},{x:14,y:4,w:5,h:2}];
  for(const {x,y,w,h} of rects) for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++)
    buffer[j*W+i]=0xff000000+j*W+i;
  const original=buffer.slice();
  extenderBordes(buffer,W,rects);
  for(let j=0;j<H;j++) for(let i=0;i<W;i++) {
    const {x,y,w,h}=rects[i<10 ? 0 : 1];
    const px=Math.max(x,Math.min(x+w-1,i)), py=Math.max(y,Math.min(y+h-1,j));
    assert.equal(buffer[j*W+i],j>=y+h+4 ? 0 : original[py*W+px]);
  }
});

test('Cada hueco de escalera excluye solo las dos caras interiores del relieve comercial',()=>{
  for(const {ids,a,b} of escalerasArriaga){
    for (const [j,id] of ids.entries()) {
      const building=town.buildings.find(o=>o.id===id);
      const sides=building.parts.flatMap(({p})=>p.map((u,i)=>[u,p[(i+1)%p.length]]))
        .filter(([u,v])=>lateralEscalera(id,u,v));
      assert.equal(sides.length,1,id);
      assert.ok(sides[0].some(([x,z])=>Math.hypot(x-[a,b][j][0],z-[a,b][j][1])<.04));
    }
  }
});

test('Los tramos omitidos no dejan restos de pared delante de las cancelas',()=>{
  assert.deepEqual(testeros([1,1,1],false),[]);
  assert.deepEqual(testeros([1,0,0,1],false),[[1,1,1],[3,2,-1]]);
  assert.deepEqual(testeros([0,1,0],false),[[0,0,1],[1,0,-1],[2,2,1],[3,2,-1]]);
  assert.deepEqual(testeros([0,0,0],true),[]);
  assert.deepEqual(testeros([1,0,0],true),[[1,1,1],[0,2,-1]]);
});

test('El atlas conserva cuatro píxeles de margen por lado y cabe incluso al reducir la resolución',()=>{
  const faces=Object.values(alzados).flat().map(casa=>({
    casa,len:casa.at[3],top:3.2*(casa.floors||1),bottom:-.16,parapet:.3
  }));
  for(const [w,limit] of [[2048,2048],[1024,1024]]){
    const {rects,H}=distribuirAlzados(faces,w,limit);
    assert.ok(H<=limit && H%8===0);
    assert.equal(new Set(rects.map(r=>r.key)).size,faces.length);
    for (const [i,r] of rects.entries()) {
      assert.ok(r.w>0 && r.h>0 && r.x>=4 && r.y>=4 && r.x+r.w+4<=w && r.y+r.h+4<=H);
      for (const s of rects.slice(0,i)){
        assert.ok(r.x>=s.x+s.w+8 || s.x>=r.x+r.w+8 || r.y>=s.y+s.h+8 || s.y>=r.y+r.h+8);
      }
    }
  }
});

test('Cada alzado está en su propia parcela y descarta el reverso y los patios',()=>{
  const existing=['resto','lomas','casco'].map(s=>read('survey/'+s).buildings);
  for(const [id,faces] of Object.entries(alzados)){
    const building=town.buildings.find(b=>b.id===id);
    assert.ok(building,id);
    if(casas[id])assert.ok(!existing.some(dict=>dict[id]),'Revisar la ficha más reciente de '+id);
    for(const f of faces){
      const [x,z,az,L]=f.at, nx=Math.sin(az*Math.PI/180),nz=-Math.cos(az*Math.PI/180);
      assert.equal(matchCasa(id,x,z,nx,nz,L),f);
      assert.equal(matchCasa(id,x,z,-nx,-nz,L),undefined);
      assert.equal(matchCasa(id,x+1,z,nx,nz,L),undefined);
      const points=building.parts.flatMap(p=>p.p);
      for(const dir of [-1,1]){
        const px=x+dir*L/2*nz, pz=z-dir*L/2*nx;
        assert.ok(points.some(([a,b])=>Math.hypot(a-px,b-pz)<.14),id+' no llega a la esquina');
      }
    }
  }
});

test('El relieve emplea los huecos de la textura en ambas escalas de planta',()=>{
  for(const d of Object.values(alzados).flat())for(const k of [.8,1.25]){
    const len=d.at[3], top=(d.floors||1)*3.2*k;
    const {bays}=dimensionesCasa({len,top,base:0,casa:d});
    for(const [i,b] of bays.entries()){
      assert.ok(b.x-b.w*.5>=0 && b.x+b.w*.5<=len && b.w>0,d.street);
      assert.ok(b.bottom>=0 && b.top>b.bottom && b.top<top,d.street);
      for(const c of bays.slice(i+1)){
        if(b.top<=c.bottom || c.top<=b.bottom)continue;
        assert.ok(Math.abs(c.x-b.x)>(b.w+c.w)/2,d.street+' '+b.kind+' y '+c.kind);
      }
    }
  }
});

test('La azotea de Machado se limita a los dos cuerpos con balaustrada',()=>{
  const b=town.buildings.find(o=>o.id==='0849405QB6304N');
  const fronts=b.parts.map(p=>cubiertaCasa(b.id,p.p)).filter(Boolean);
  assert.equal(fronts.length,2);
  assert.ok(fronts.every(d=>d.cap==='turned'));
  assert.equal(cubiertaCasa('otra referencia',b.parts[3].p),undefined);
});

test('El portón de cada patio ocupa un único lindero de su parcela',()=>{
  for(const [id,d] of Object.entries(puertasPatio)){
    const ring=town.parcels.find(q=>q.id===id).p;
    const [x,z,,w]=d.at;
    const edges=ring.filter(([a,b],i)=>{
      const [c,e]=ring[(i+1)%ring.length];
      return Math.hypot((a+c)/2-x,(b+e)/2-z)<.08 && Math.abs(Math.hypot(a-c,b-e)-w)<.06;
    });
    assert.equal(edges.length,1,id);
  }
});

test('Ninguna pieza tiene dimensiones inválidas ni umbrales hasta el suelo en plantas altas',()=>{
  for(const [id,faces] of Object.entries(alzados)) for(const d of faces){
    const len=d.at[3], top=(d.floors||1)*3.2;
    const check=(...a)=>assert.ok(a.every(Number.isFinite),id);
    for(const rs of [-1,1]){
      relieveCasa({b:{id},casa:d,len,base:0,top,parapet:.1},{
        rs,C:color=>color, P:(...p)=>p,
        box(t,out,y,w,h,depth,c){
          check(t,out,y,w,h,depth);
          assert.ok(w>0 && h>0 && depth>0 && c,id);
        },
        quad(_,a,b,c,e){check(...a,...b,...c,...e);},
        ironP(t,out,y,w,h){check(t,out,y,w,h);},
        frame(t,y,w,h){check(t,y,w,h);},
        threshold(t,y,w){check(t,y,w);assert.ok(y<.5,id);}
      });
    }
  }
});

test('Cada local ocupa su propio vano y el marcador está delante de sus letras',()=>{
  const ficha=read('survey/casco').buildings;
  for(const [id,faces] of Object.entries(comercios)){
    const b=ficha[id];
    for (const [i,f] of [b,b.shop2].entries()) {
      const xy=ubicacionLocal(id,i+1);
      const ds=faces.filter(d=>d.rotulos?.some(r=>r[0]===i+1));
      if(!f?.shop||f.sign===''){
        assert.equal(ds.length,0,id);
        assert.equal(xy,undefined);
        continue;
      }
      assert.equal(ds.length,1,id+' '+f.shop);
      const d=ds[0], [x,z,bearing,L]=d.at;
      const [,u,w,,,out=0]=d.rotulos.find(r=>r[0]===i+1);
      assert.ok(u-w*.5>=0 && u+w*.5<=1);
      const a=bearing*Math.PI/180, dx=xy[0]-x, dz=xy[1]-z;
      assert.ok(Math.abs((.5-u)*L-dx*Math.cos(a)-dz*Math.sin(a))<.001);
      assert.ok(dx*Math.sin(a)-dz*Math.cos(a)>out+.5);
      if(d.numero){
        const portals=town.addresses.filter(v=>v.s.includes('Arriaga'));
        const distance=p=>Math.hypot(p.p[0]-xy[0],p.p[1]-xy[1]);
        assert.equal(portals.sort((a,b)=>distance(a)-distance(b))[0].n,String(d.numero),f.shop);
      }
    }
  }
  const id='0451415QB6305S', [x,z]=ubicacionLocal(id);
  const [u,v]=ubicacionLocal(id,2);
  assert.ok(Math.hypot(x-u,z-v)>3);
  assert.equal(ficha[id].shop2.sameFace,true);
});
