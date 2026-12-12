import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCollider } from '../src/collide.js';

test('el perfil encuentra el primer muro aunque la rejilla lo devuelva después',()=>{
  const col=makeCollider([[3,-1,3,1],[.5,-1,.5,1],[2,0,2,2],[4,-1,4,1]],1);
  assert.equal(col.intersection(0,0,4,0),.125);
  assert.equal(col.intersection(4,0,0,0),.25);
  assert.equal(col.intersection(3,0,4,0),1);
  assert.equal(col.intersection(0,3,4,3),1);
  assert.equal(col.crosses(0,0,.5,0),false);
  assert.equal(col.crosses(0,0,.51,0),true);
});

test('la distancia a la tapia conserva los intervalos de 25 cm del tráfico',()=>{
  const col=makeCollider([[-2,-1,-2,2],[.45,3,.45,-2],[-1,-3,3,.2],[0,2,3,2]],1);
  for(let n=0;n<360;n++){
    const dx=Math.cos(n), dz=Math.sin(n);
    const t=col.intersection(0,0,4*dx,4*dz);
    let a=0, b=4;
    if(!col.crosses(0,0,4*dx,4*dz)) a=5;
    else for(let j=0;j<4;j++) {
      const m=(a+b)/2;
      if(col.crosses(0,0,dx*m,dz*m)) b=m; else a=m;
    }
    assert.equal(t===1 ? 5 : Math.floor(t*16)/4,a);
  }
});
