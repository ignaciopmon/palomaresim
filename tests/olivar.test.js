import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { integrarOlivares, repartirOlivos } from '../src/olivar.js';
import { recortarCopas } from '../src/props.js';
import { ALCORQUES, ARBOLADO_MORERAS, OMBU, FUENTE, JUEGOS_MORERAS } from '../src/moreras.js';

const datos = JSON.parse(fs.readFileSync(new URL('../public/data/olivar.json',import.meta.url)));
const filas = Object.values(datos.olivar).flat();
const key = ([x,z])=>x+','+z;

test('El recorte de copas conserva sombras, colores y troncos al girar la cámara',()=>{
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),3);
  const reg=mesh.clone();
  for(let i=0;i<3;i++){
    mesh.setMatrixAt(i,new THREE.Matrix4().makeTranslation(i*8,0,0));
    mesh.setColorAt(i,new THREE.Color(i/2,1,1));
  }
  reg.instanceMatrix=mesh.instanceMatrix.clone();
  reg.instanceColor=mesh.instanceColor.clone();
  const L={mesh,reg,ids:new Uint32Array([0,1,2]),selected:new Uint32Array([0,1,2]),
    bounds:new Float32Array([0,0,0,1,8,0,0,1,16,0,0,1])};
  const junto=x=>({intersectsSphere:s=>Math.abs(s.center.x-x)<s.radius+2});
  recortarCopas(L,junto(16),junto(8));
  assert.equal(mesh.count,2);
  assert.equal(mesh.instanceMatrix.array[12],8);
  assert.equal(mesh.instanceColor.array[3],1);
  const version=mesh.instanceMatrix.version;
  recortarCopas(L,junto(16),junto(8));
  assert.equal(mesh.instanceMatrix.version,version);
  recortarCopas(L,junto(100),null);
  assert.equal(mesh.count,0);
  recortarCopas(L,{intersectsSphere:()=>true},null);
  assert.equal(mesh.count,3);
  assert.equal(reg.instanceMatrix.array[12],0);
  assert.deepEqual(mesh.instanceMatrix.array,reg.instanceMatrix.array);
  assert.deepEqual(mesh.instanceColor.array,reg.instanceColor.array);
});

test('el inventario de olivar conserva medidas, separación y perfiles de copa',()=>{
  assert.equal(Object.keys(datos.olivar).length,24);
  assert.equal(filas.length,2451);
  assert.equal(filas.filter(p=>p[3]>0).length,2364);
  assert.equal(filas.filter(([x,z])=>Math.abs(x+2391)<62.5 && Math.abs(z-380)<47).length,156);
  const orden = filas.slice().sort((a,b)=>a[0]-b[0]);
  for(let i=0;i<orden.length;i++) {
    const [x,z,r,h,perfil]=orden[i];
    assert.ok(orden[i].every(Number.isFinite));
    assert.ok(r>=1 && r<=3.4 && (h===0 || h>=2 && h<=8));
    assert.ok(Number.isInteger(perfil) && perfil>=0 && perfil<4096);
    for(let j=i+1;j<orden.length && orden[j][0]-x<3.54;j++)
      assert.ok(Math.hypot(orden[j][0]-x,orden[j][1]-z)>3.54);
  }
});

test('la integración por coordenada solo sustituye detecciones existentes y es idempotente',()=>{
  const base=JSON.parse(fs.readFileSync(new URL('../public/data/trees.json',import.meta.url)));
  const claves=new Set(base.map(key)), retirar=new Set(datos.retirar.map(key));
  assert.equal(retirar.size,1156);
  for(const k of retirar) assert.ok(claves.has(k));
  assert.equal(integrarOlivares(null,datos),null);
  assert.equal(integrarOlivares(base,null),base);
  const nueva=integrarOlivares(base,datos);
  assert.equal(nueva.length,base.length-retirar.size+filas.length);
  assert.equal(nueva.filter(t=>t[5]==='olivar').length,filas.length);
  assert.deepEqual(integrarOlivares(nueva,datos),nueva);
  assert.ok(base.every(t=>t[5]!=='olivar'));
});

test('mover la cámara o cambiar calidad no pierde olivos, matrices ni colores',()=>{
  function lote(n) {
    return {
      instanceMatrix:new THREE.InstancedBufferAttribute(new Float32Array(16*n),16),
      instanceColor:new THREE.InstancedBufferAttribute(new Float32Array(3*n),3)
    };
  }
  const reg=lote(5), mesh=lote(4), compacto=lote(4), ids=Uint32Array.from([2,4,0,3]);
  const l={reg,mesh,compacto,ids};
  for(let i=0;i<5;i++) {
    new THREE.Matrix4().makeTranslation(i*10,3,i).toArray(reg.instanceMatrix.array,16*i);
    reg.instanceColor.setXYZ(i,i,5-i,8);
  }
  for(const [x,r,esperados] of [[0,30,2],[9,30,3],[9,3,0],[24,12,2],[25,70,4],[100,10,0],[0,30,2]]) {
    repartirOlivos(l,x,0,r);
    assert.equal(mesh.count,esperados);
    const vistos=[];
    for(const obj of [mesh,compacto]) for(let j=0;j<obj.count;j++) {
      const i=obj.instanceColor.getX(j);
      vistos.push(i);
      assert.equal(obj===mesh,Math.hypot(10*i-x,i)<r);
      for(const [attr,n] of [['instanceMatrix',16],['instanceColor',3]])
        assert.deepEqual(obj[attr].array.slice(j*n,(j+1)*n),reg[attr].array.slice(i*n,(i+1)*n));
    }
    assert.deepEqual(vistos.sort(),[0,2,3,4]);
  }
  const version=mesh.instanceMatrix.version;
  repartirOlivos(l,1,1,30);
  assert.equal(mesh.instanceMatrix.version,version);
});

test('solo las dos palmeras de los alcorques están en el área de juegos',()=>{
  const {x,z,ang}=JUEGOS_MORERAS;
  const enJuegos = ARBOLADO_MORERAS.filter(([,a,b])=>
    Math.abs((a-x)*Math.cos(ang)+(b-z)*Math.sin(ang))<12.1 &&
    Math.abs((b-z)*Math.cos(ang)-(a-x)*Math.sin(ang))<6.8);
  assert.deepEqual(enJuegos.map(t=>t.slice(0,3)),ALCORQUES.map(p=>['palmera',...p]));
  for(const [,a,b] of ARBOLADO_MORERAS) {
    assert.ok(Math.hypot(OMBU.x-a,OMBU.z-b)>6.2);
    assert.ok(Math.hypot(FUENTE.x-a,FUENTE.z-b)>FUENTE.r);
  }
});
