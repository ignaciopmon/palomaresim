// Medida local con la GPU del equipo. No se mezcla con la referencia de Chromium por software.
import fs from 'node:fs';
import { makeSnapshot, build, serve, cleanup } from './lib/snapshot.js';
import { openGame, CHROME_ARGS } from './lib/browser.js';

const label = (process.argv[2] || 'recorrido').replace(/[^a-zA-Z0-9_-]/g,'');
const prefix = 'tests/out/'+label;
const shots = {
  centro: [-45,42,90,44,0,14], lomas: [-1086,25,559,-1018,0,500],
  iglesia: [25.7,1.7,36.2,53.2,1.5,24.3], patios: [-952,14,1133,-879,1,1108],
  machado: [-11,1.9,-84,39,1.55,-80], campo: [-943,51,1251,-876,0,1298],
  sanantonio: [-1637,2,540,-1547,1.35,493], poniente: [-570,42,600,-700,1,454],
  puerta0: [1.741,1.8,-14.655,-3.48,1.7,-11.293],
  puerta2: [-14.379,1.8,-63.685,-19.768,1.7,-60.6],
  cancela2: [-176.948,1.65,223.214,-181.33,1.55,217.82]
};
const routes = {
  casco: [-11,2,-84,39,1.7,-80,29,2.4],
  aljarafe: [-1199,2.6,340,-1282,1.8,306,-31,-12.7],
  tejados: [-1086,31,559,-1018,0,500,40,-23]
};
const S=makeSnapshot(console.log);
let G, server;
try {
  const b=build(S); if(!b.ok) throw Error(b.log);
  server=await serve(S,console.log);
  CHROME_ARGS.splice(0,CHROME_ARGS.length,'--enable-gpu','--ignore-gpu-blocklist','--enable-precise-memory-info');
  if (process.platform==='win32') CHROME_ARGS.push('--use-angle=d3d11');
  G=await openGame(server.url,{query:'nostart=1&hora=13&calidad=media&cam='+shots.centro.join(','),viewport:{width:1280,height:720}});
  const gpu=await G.ev(()=>{
    const gl=window.__game.renderer.getContext(), info=gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  const stats=await G.ev(()=>{
    const {blds,facade3d,gateAddresses,render,scene,collider}=window.__game.ctx;
    const matches=blds.faces.filter(f=>f.entrance), errors=matches.map(f=>f.entrance.d).sort((a,b)=>a-b);
    // Medir la colisión terminada, incluido el retranqueo del muro respecto al lindero.
    const gates=collider.segs.filter(s=>s.tipo==='cancela');
    const offsets=[];
    for (const {p:[x,z]} of gateAddresses || []) {
      let d2=Infinity;
      for (const [ax,az,bx,bz] of gates) d2=Math.min(d2,((ax+bx)/2-x)**2+((az+bz)/2-z)**2);
      offsets.push(Math.sqrt(d2));
    }
    offsets.sort((a,b)=>a-b);
    const {copasPNOA,ejesPNOA,alturasLidar}=scene.getObjectByName('props').userData.counts;
    return {quality:render.level,ratio:render.pixelRatio,copasPNOA,ejesPNOA,alturasLidar,
      parkingExcluded:scene.getObjectByName('parked-cars')?.userData.reserved, gates:gateAddresses?.size, matched:facade3d?.stats?.surveyed,
      gateDistance50:offsets[Math.floor(offsets.length/2)],gateDistanceMax:offsets.at(-1),
      distance50:errors[Math.floor(errors.length/2)],distanceMax:errors.at(-1),
      roofs:[...blds.tiles.values()].filter(t=>t.near && t.t.roofReady?.value).length};
  });
  const result={gpu,load:G.loadMs,stats,routes:{}};
  console.log('datos',stats);
  console.log(gpu,G.loadMs);
  if (/swiftshader|llvmpipe/i.test(gpu)) throw Error('GPU no disponible');
  if (stats.quality!=='media') throw Error('La calidad de la prueba debe ser media');
  const prepare=async cam=>G.ev(async cam=>{
    const g=window.__game;
    g.freeCam=cam.slice(0,6); g.plan(cam[0],cam[2],true);
    for(let i=0;i<60 || (g.stream.pending && i<300);i++){
      g.step(1/60,false);
      if(i%10===0){g.stream.flush(450,400);await new Promise(r=>setTimeout(r,12));}
    }
    for(let i=0;i<6;i++) {await new Promise(requestAnimationFrame); g.step(1/60,true);}
  },cam);
  for(const [name,cam] of Object.entries(routes)){
    await prepare(cam);
    const r=await G.ev(async cam=>{
      const g=window.__game, cost=[], frames=[], draws=[], triangles=[];
      const n=150;
      for(let i=-16;i<n;i++){
        await new Promise(requestAnimationFrame);
        const t=Math.max(0,i)/(n-1), x=t*cam[6], z=t*cam[7];
        g.freeCam=[cam[0]+x,cam[1],cam[2]+z,cam[3]+x,cam[4],cam[5]+z];
        const start=performance.now();
        g.step(1/60,true);
        if(i>=0){
          frames.push(start);
          cost.push(performance.now()-start);
          draws.push(g.renderer.info.render.calls);
          triangles.push(g.renderer.info.render.triangles);
        }
      }
      await new Promise(requestAnimationFrame);
      const end=performance.now(), intervals=frames.map((t,i)=>(frames[i+1]??end)-t);
      const quant=(a,p)=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*p)-1];
      const mean=a=>Math.round(a.reduce((s,v)=>s+v,0)/a.length);
      return {ms:(end-frames[0])/n,p95:quant(intervals,.95),long:intervals.filter(d=>d>50).length,
        cpu50:quant(cost,.5),cpu95:quant(cost,.95),calls:mean(draws),tris:mean(triangles),intervals};
    },cam);
    result.routes[name]=r;
    console.log(name,JSON.stringify({...r,intervals:undefined}));
  }
  fs.writeFileSync(prefix+'.json',JSON.stringify(result));
  if(!process.argv.includes('--solo-rutas')) for(const [name,cam] of Object.entries(shots)){
    await prepare(cam);
    await G.page.screenshot({path:prefix+'-'+name+'.png',timeout:120000});
    console.log(name,await G.ev(()=>window.__game.renderer.info.render.triangles));
  }
  console.log(G.errors,G.warnings.slice(0,5),G.pageErrors);
  if(G.errors.length || G.pageErrors.length) process.exitCode=1;
} finally { await G?.close(); server?.stop(); cleanup(S); }
