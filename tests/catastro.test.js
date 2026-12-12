import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { integrarCatastro } from '../src/catastro.js';
import { matchNave, naves, vados, vadosNaves, solarNave } from '../src/naves.js';
import { hasShopLabel } from '../src/storefronts.js';
import { drivewayIndex } from '../src/entrances.js';
import { accesosPadel, clubPadel, incluirPadel, cotaPadel, pasoPadel, vadosPadel } from '../src/padel.js';
import { pointInPoly } from '../src/collide.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../public/data/'+name+'.json',import.meta.url)));
const base=read('town'), extra=read('catastro');
const buildings=new Map(base.buildings.map(b=>[b.id,b]));

test('Seis pistas de 200 m² con las cuatro esquinas sobre su plataforma',()=>{
  const town={parcels:base.parcels,areas:[]};
  incluirPadel(town);
  incluirPadel(town);
  assert.equal(town.areas.length,6);
  for(const [i,{p}] of town.areas.entries()){
    assert.ok(Math.abs(area(p)-200)<.00001);
    for(const [x,z] of p)assert.ok(pointInPoly(x,z,clubPadel.p));
    for(const q of p)assert.ok(Math.abs(cotaPadel(...q)-[48.34,48.34,47.54,47.54,48.34,47.54][i])<.001);
  }
  const ocupado=drivewayIndex(vadosPadel(town));
  for(const a of accesosPadel){
    const x=a.x+a.nx*4, z=a.z+a.nz*4;
    assert.equal(pasoPadel(x,z,.85),true);
    assert.ok(ocupado({x,z,heading:Math.atan2(a.nx,-a.nz)},4.5,1.9));
    assert.ok(!pasoPadel(x-a.nz*4,z+a.nx*4,.85));
  }
});
const area=ring=>Math.abs(ring.reduce((a,[x,z],i)=>{
  const [u,v]=ring.at(i-1);return a+u*z-v*x;
},0))*.5;

test('Las partes conservan su huella, referencia y correspondencia con LiDAR y ortofoto',()=>{
  const town={addresses:[],pools:[],buildings:structuredClone(base.buildings)};
  const lidar={},roofs={};
  integrarCatastro(town,extra,lidar,roofs);
  const censo=Object.assign({},...['casco','resto','lomas'].map(s=>read('survey/'+s).buildings));
  let n=0, measured=0;
  for(const {id,cat,parts} of town.buildings){
    if(!extra.buildings[id])continue;
    n++;
    assert.equal(censo[id],undefined);
    assert.match(cat,/^[0-9A-Z]{14}$/);
    const prev=buildings.get(id).parts;
    assert.equal(prev.length,1);
    const before=area(prev[0].p)-(prev[0].h||[]).reduce((a,p)=>a+area(p),0);
    const now=parts.reduce((s,p)=>s+area(p.p),0);
    assert.ok(Math.abs(before-now)/before<.0061,id);
    assert.equal(parts.length,lidar[id].length);
    assert.equal(parts.length,roofs[id].length);
    const heights=[];
    for(const [i,p] of parts.entries()){
      assert.ok(p.f>0 && area(p.p)>=5);
      assert.ok(Number.isInteger(roofs[id][i]) && roofs[id][i]>1);
      const h=lidar[id][i];
      if(h!==null){
        assert.ok(h>=p.f*2.2 && h<=p.f*3.75+1.5);
        heights.push(h); measured++;
      }
    }
    assert.ok(Math.max(...heights)-Math.min(...heights)>=1.5);
  }
  assert.equal(n,Object.keys(extra.buildings).length);
  assert.ok(n>=217 && measured>=468);
});

test('Solo se añaden entradas identificadas, sin repetir calle y número',()=>{
  const names=new Set(base.roads.map(r=>r.n));
  const keys=new Set(base.addresses.map(a=>a.s+'/'+a.n));
  const points=new Set(base.addresses.map(a=>a.p.join('/')));
  for(const {s,n,p,k} of extra.addresses){
    assert.equal(k,'e');
    assert.ok(names.has(s));
    assert.match(n,/^\d/);
    const key=s+'/'+n, loc=p.join('/');
    assert.ok(!keys.has(key) && !points.has(loc),key);
    keys.add(key);points.add(loc);
  }
  assert.ok(extra.addresses.length>=916);
});

test('Los vasos conservan su contorno individual y no repiten los ya incluidos',()=>{
  const ids=new Set(base.pools.map(p=>JSON.stringify(p.p)));
  for(const {p} of extra.pools){
    assert.ok(p.length>=3 && area(p)>0);
    assert.ok(p.every(([x,z])=>Number.isFinite(x) && Number.isFinite(z)));
    const key=JSON.stringify(p);
    assert.ok(!ids.has(key));ids.add(key);
  }
  assert.ok(extra.pools.length>=1543);
});

test('Los rótulos van en la fachada documentada y las calles de acceso quedan libres',()=>{
  const censo=Object.assign({},...['casco','resto','lomas'].map(s=>read('survey/'+s).buildings));
  const reservas=vadosNaves(base), blocks=drivewayIndex(reservas);
  assert.equal(vados.length,33);
  for(const {datos:d,ref,nx,nz} of vados){
    assert.ok(base.parcels.some(p=>p.id===ref));
    const [x,z,,w]=d.at;
    assert.equal(matchNave(d.id,x,z,nx,nz,w),d);
    assert.equal(matchNave(d.id,x,z,-nx,-nz,w),undefined);
    assert.equal(hasShopLabel(d.id,censo[d.id]),!!d.placa,d.id);
    if(d.placa){
      const [u,l]=d.placa;
      assert.ok(u>l/2 && u+l/2<1,d.id);
    }
    assert.equal(naves[d.id].filter(f=>!f.tipo).length,1);
  }
  for(const s of reservas){
    const x=(s[0]+s[2])/2+2*s.nx, z=(s[1]+s[3])/2+2*s.nz;
    assert.ok(blocks({x,z,heading:Math.atan2(s.nx,-s.nz)},4,1.8));
  }
});

test('Las filas fotovoltaicas se orientan al cielo en los dos niveles de detalle',()=>{
  for(const lod of [true,false]){
    let count=0;
    for(const [id,[d]] of Object.entries(naves)){
      const buf={pos:[],nor:[],col:[],idx:[]};
      solarNave(d.numero,buildings.get(id).parts[0].p,55,buf,lod);
      if(!buf.pos.length)continue;
      count++;
      assert.ok(buf.pos.every(Number.isFinite));
      assert.equal(buf.pos.length,buf.nor.length);
      assert.equal(buf.pos.length,buf.col.length);
      for(let j=0;j<buf.idx.length;j+=3){
        const [i,k,s]=buf.idx.slice(j,j+3).map(n=>n*3), p=buf.pos;
        const cross=(p[k]-p[i])*(p[s+2]-p[i+2])-(p[k+2]-p[i+2])*(p[s]-p[i]);
        assert.ok(cross<1e-6,id);
      }
    }
    assert.equal(count,8);
  }
});
