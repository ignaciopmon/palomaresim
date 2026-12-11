import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { matchEntrances, gateLayout, drivewayIndex } from '../src/entrances.js';
import { terrainCuller } from '../src/terrain-cull.js';
import { freeAfterUpload } from '../src/stream.js';
import { surveyedRoof } from '../src/roofs.js';

const front = {a:[-4,-1],c:[6,-1],len:10};
const entry = {p:[-1,-1.23],k:'e'};

test('El aparcamiento en línea y en batería deja despejado el portón, incluso entre celdas',()=>{
  const gate = Object.assign([14.5,0,17.5,0],{tipo:'porton',nx:0,nz:1});
  const blocks = drivewayIndex([gate]);
  assert.ok(blocks({x:13,z:3,heading:Math.PI/2},4.4,1.9));
  assert.ok(blocks({x:16,z:5,heading:0},4.4,1.9));
  assert.ok(!blocks({x:13,z:3,heading:0},4.4,1.9));
  assert.ok(!blocks({x:16,z:7,heading:Math.PI/2},4.4,1.9));
  assert.ok(!blocks({x:16,z:-3,heading:0},4.4,1.9));
});

test('Solo se proyectan entradas, en el frente más próximo, sin doblar esquinas',()=>{
  const rear = {...front,a:[-4,-1.8],c:[6,-1.8]};
  const addresses = [entry,{...entry,k:'p'},{p:[-4.01,-1],k:'e'},{p:[3,0],k:'e'}];
  const result = matchEntrances([rear,front],addresses);
  assert.equal(result.size,1);
  assert.equal(result.get(front).t,3);
  assert.ok(Math.abs(result.get(front).d-.23)<1e-6);
  assert.equal(matchEntrances([front],[entry,{p:[3,-1],k:'e'}]).get(front),null);
});

test('El centro peatonal se conserva a ambos lados de un portón o en una cancela sola',()=>{
  for (const t of [1.4,4,8.5]) {
    const g = gateLayout(10,t,true);
    assert.ok(g.center-g.width/2>=.7 && g.center+g.width/2<=9.3);
    const center = g.center + (g.carFirst ? 1 : -1)*(g.width-1)/2;
    assert.ok(Math.abs(center-t)<1e-6);
  }
  assert.equal(gateLayout(4,.3,true),null);
  assert.equal(gateLayout(4,2,true).width,1);
  assert.equal(gateLayout(10,4,false).width,1);
});

test('Al girar la cámara, la malla de terreno recupera los índices originales sin perder el faldón',()=>{
  const geo = new THREE.BufferGeometry(), seg=10;
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-10,0,-10),new THREE.Vector3(10,2,10));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(),16);
  const original = Uint16Array.from({length:6*seg*seg+48*seg},(_,i)=>i);
  geo.setIndex(new THREE.BufferAttribute(original.slice(),1));
  const select = terrainCuller(geo,seg);
  freeAfterUpload(geo);
  geo.index.onUploadCallback();
  const partial = {intersectsBox:b=>b.max.x<=-2};
  select(partial);
  assert.equal(geo.drawRange.count,6*seg*4+48*seg);
  const version = geo.index.version;
  select(partial);
  assert.equal(geo.index.version,version);
  select({intersectsBox:()=>true});
  assert.equal(geo.drawRange.count,original.length);
  assert.deepEqual(geo.index.array.slice(6*seg*seg),original.slice(6*seg*seg));
  assert.deepEqual(geo.index.array.slice().sort(),original);
  for (let i=0;i<6*seg*seg;i+=3) {
    assert.equal(geo.index.array[i]%3,0);
    assert.equal(geo.index.array[i+1],geo.index.array[i]+1);
    assert.equal(geo.index.array[i+2],geo.index.array[i]+2);
  }
});

test('La cubierta reutiliza la textura del terreno y deja de usarla al descargar la tesela',()=>{
  const base = new THREE.MeshStandardMaterial();
  const tile = {has:true,roofPhoto:{value:null},roofReady:{value:0},uni:{uTile:{value:new THREE.Vector3(-400,0,400)}}};
  const mat = surveyedRoof(base,tile);
  assert.equal(mat,surveyedRoof(base,tile));
  assert.equal(base,surveyedRoof(base,{has:false}));
  const shader={...THREE.ShaderLib.standard,uniforms:{}};
  mat.onBeforeCompile(shader);
  tile.roofPhoto.value=new THREE.Texture();
  tile.roofReady.value=1;
  assert.equal(shader.uniforms.roofPhoto.value,tile.roofPhoto.value);
  assert.equal(shader.uniforms.roofBounds,tile.uni.uTile);
  tile.roofReady.value=0;
  tile.roofPhoto.value=null;
  assert.equal(shader.uniforms.roofReady.value,0);
  assert.equal(shader.uniforms.roofPhoto.value,null);
});
