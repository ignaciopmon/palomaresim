// Medida local con la GPU del equipo. No se mezcla con la referencia de Chromium por software.
import fs from 'node:fs';
import { makeSnapshot, build, serve, cleanup } from './lib/snapshot.js';
import { openGame, CHROME_ARGS } from './lib/browser.js';

const label = (process.argv[2] || 'recorrido').replace(/[^a-zA-Z0-9_-]/g,'');
const prefix = 'tests/out/'+label;
const locales=process.argv.includes('--comercios');
const vegetacion=process.argv.includes('--vegetacion');
const catastro=process.argv.includes('--catastro');
const shots = catastro ? {
  aerea:[-1282,66,451,-1272,0,405],
  alzado:[-1252,18,390,-1276,1,406],
  suelo:[-1294.52,1.8,388.94,-1259,1.8,407.4],
  entrada:[-1239,2,424,-1262,2,408],
  carretera:[-1307,2,383,-1287,2,396],
  red:[-1266,1.8,429.64,-1258.71,1.8,415.45],
  n008574:[-1226.417,1.9,404.22,-1217.27,3.038,410.33],
  n008575:[-1219.758,1.9,394.232,-1210.6,3.038,400.325],
  n008580:[-1208.079,1.9,376.701,-1198.925,2.548,382.8],
  n008581:[-1128.918,1.9,376.697,-1142.91,3.296,370.055],
  n010081:[-1233.102,1.9,414.245,-1223.945,3.038,420.34],
  n010082:[-1239.209,1.9,423.401,-1230.065,3.038,429.515],
  n010087:[-1258.056,1.9,451.007,-1250.51,2.548,459.01],
  n010088:[-1266.33,1.9,457.971,-1258.785,3.038,465.975],
  n010089:[-1273.65,1.9,464.875,-1266.1,3.038,472.875],
  n010096:[-1280.944,1.9,471.75,-1273.405,3.038,479.76],
  n010097:[-1288.26,1.9,478.64,-1280.715,3.038,486.645],
  n010098:[-1304.636,1.9,494.377,-1296.995,3.038,502.29],
  n010099:[-1296.22,1.9,486.246,-1288.575,3.038,494.155],
  n010090:[-1212.807,1.9,497.798,-1220.38,3.766,489.82],
  n010091:[-1204.601,1.9,489.135,-1213.18,3.8,482.25],
  n010095:[-1221.167,1.9,505.733,-1228.74,3.775,497.755],
  sur:[-980,52,554,-977,0,519],
  norte:[-627,46,-256,-616,0,-283],
  olivos:[-1385,46,1294,-1384,0,1257],
  grupo:[-1266,3.3,453,-1274,3.65,481],
  taller:[-1223,2,402,-1206,3.2,400],
  esquina:[-1271,3,548,-1274,3.8,528],
  bloque:[-1258,115,520,-1220,0,443],
  puebla:[-1194,3.8,465,-1190,3.6,442],
  acera:[-1230,2.1,408,-1200,3.2,377],
  volumenes:[-1548,27,479,-1564,3,436],
  tejados:[-1571,48,326,-1596,3,301],
  fachada:[-1194.6,2.4,365.5,-1195,2.6,375],
  solar:[-1206,57,441,-1203,4,411],
} : vegetacion ? {
  olive:[-2390,65,387,-2390,0,379],
  hileras:[-2341,11,408,-2401,4,375],
  cerca:[-2372,2.1,397,-2381,2.1,391],
  campo:[-2293,113,701,-2351,8,506],
  norte:[-21,66,-424,16,2,-536],
  este:[174,65,72,304,0,113],
  frente:[-98,36,980,-94,3,918],
  olivo:[-2231,25,966,-2258,3,895],
  rosado:[-434,62,-412,-432,0,-420],
  rosado2:[-409,9,-367,-431,4,-416],
  rosado3:[-505,49,-410,-519,0,-425],
  morera:[37,58,68,35,0,64],
  morera2:[51,2,63,29,4,69],
  sant:[-1871,68,712,-1871,0,703],
  sant2:[-1891,11,780,-1896,2,716],
  sant3:[-1442,48,456,-1440,0,444],
  gines:[-366,34,720,-380,1,680],
  coles:[-357,52,457,-347,1,451],
  coria:[-143,2.2,141,-152,1.9,153],
  caballo:[-979,49,-56,-979,1,-69],
  and:[18,32,28,21,0,22],
  casa:[-241,2.4,255,-242,2,272],
  pinar:[-1140,68,1337,-1145,2,1328],
  lomas:[-1401,23,357,-1449,7,322],
  mmj:[41.5,26,84,41.5,1,82],
  mmp:[54,2.4,76,45,2,81],
  fuente:[37,2,62,49,1.4,56.3],
  ombu:[53,2,69,61,3,58],
  morera3:[31,2,73,17,3,71],
} : locales ? {
  esc19:[-187.84,1.85,-202.36,-192.21,1.63,-203.33],
  esc03:[-199.5,1.8,-139,-204.53,1.74,-140.28],
  esc09:[-196.67,1.8,-155.96,-201.32,1.72,-156.78],
  s15b:[-190.1,1.92,-182.8,-196,2.09,-183.7],
  s11b:[-193,1.82,-166.9,-199.1,1.74,-167.6],
  s17:[-186,2.15,-190,-194.5,2.65,-191.9],
  esc17:[-191.4,1.85,-187.25,-195.205,1.59,-187.99],
  s23:[-182,2.1,-214,-190,3,-214.6],
  s6:[-183.49,2.1,-206.21,-191.34,2.75,-207.75],
  s19:[-185,2.1,-197,-193,2.9,-199],
  s8:[-189.22,2.1,-174.35,-197.56,2.75,-175.97],
  esc11:[-194.76,1.88,-171,-198.4,1.85,-171.64],
  s09:[-192,2.1,-159,-200.6,2.68,-160.5],
  s7b:[-196,1.88,-150.91,-202.36,1.8,-152.4],
  s11:[-195.86,2.1,-142.98,-203.71,2.75,-144.52],
  s3b:[-199.7,1.91,-134.9,-205.38,1.85,-136.1],
  s13:[-199.9,2.1,-129.03,-206.48,2.75,-130.32],
  caja:[-126,2.2,107,-136,2.4,115],
  s1b:[-128.31,2.1,120.57,-134.84,2.75,117.53],
  s2a:[-148.09,2.1,162.68,-154.62,2.75,159.63],
  cor3:[-189.48,2.24,402.93,-185.5,2.2,403.3],
  cor2:[-189.78,2.1,381.8,-181.88,2.85,389.35]
} : {
  cesta:[-381,1.8,700,-377.2,1.8,693], pista2:[-400,3.8,678,-389,1.4,677],
  gines:[-374,2,705,-362,2,699], pista:[-395,1.7,671,-388,2.1,683], caballo:[-1031,35,-48,-979,1,-69],
  escalera: [-9.81,1.77,52.4,-10.7,1.85,46], tienda:[.883,1.9,47.763,-2.2,2.1,42.5],
  foncu:[-142.989,1.9,141.711,-137.1,2.1,143.3], farmacia:[-175.416,1.9,287.564,-181.5,2.1,288],
  naranjo:[-167.892,1.9,209.497,-161.8,2.1,209.8], optica:[-110.87,1.9,92.222,-116.9,2.1,91.3],
  centro: [-45,42,90,44,0,14], lomas: [-1086,25,559,-1018,0,500],
  iglesia: [25.7,1.7,36.2,53.2,1.5,24.3], patios: [-952,14,1133,-879,1,1108],
  machado: [-11,1.9,-84,39,1.55,-80], campo: [-943,51,1251,-876,0,1298],
  sanantonio: [-1637,2,540,-1547,1.35,493], poniente: [-570,42,600,-700,1,454],
  puerta0: [1.741,1.8,-14.655,-3.48,1.7,-11.293],
  puerta2: [-14.379,1.8,-63.685,-19.768,1.7,-60.6],
  clinica: [-141.2,2,306.2,-152.4,2.1,305.6], cortinales:[16.5,1.9,29,8,2,32],
  asador: [-8.7,1.9,132.5,-15.2,2.1,134.2], huerto:[-18.5,1.85,165,-19.7,2.1,158.7],
  carniceria:[-167.4,1.9,205.8,-161.8,2.1,209.6],
  cancela2: [-176.948,1.65,223.214,-181.33,1.55,217.82]
};
const routes = catastro ? {
  umbre:[-1262,2.1,443,-1220,3.8,414,39,-55],
  puebla:[-1171,3.1,430,-1200,3.7,452,-30,43],
  parcelas:[-1548,27,479,-1564,3,436,-24,-48],
  piscinas:[-946,28,549,-977,3,518,-42,-23],
  rosado:[-384,14,-433,-456,6,-410,-45,10],
} : vegetacion ? {
  rosado:[-384,14,-433,-456,6,-410,-45,10],
  olivar:[-2355,5,414,-2390,2.5,397,-39,-18],
  sanantonio:[-1860,15,765,-1880,5,707,-40,-49],
  morera:[63,3.8,66,21,4.2,69,-32,-4],
  lomas:[-1258,4,365,-1280,2,362,-24,-10],
} : locales ? {
  arriaga:[-192.99,2.1,-163.4,-199.1,2.36,-173.44,7.1,-39.35],
  terrazas:[-194,2.1,-161,-201.3,2.5,-153.3,-4.88,27.7],
  coria:[-146,2.26,161,-154.8,2.4,159.2,17,-52],
  virgen:[-193.8,2.26,402.4,-185,2.6,400,0,-18]
} : {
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
  const start=catastro ? routes.umbre.slice(0,6) : vegetacion ? routes.rosado.slice(0,6) : locales ? routes.arriaga.slice(0,6) : shots.centro;
  // El navegador de pruebas omite la precompilación por defecto. Activarla
  // explícitamente permite reproducir el arranque de un navegador normal.
  const precompilar=process.argv.includes('--precompilar');
  const query='nostart=1&hora=13&calidad=media&cam='+start.join(',')+(precompilar?'&precompilar=1':'');
  G=await openGame(server.url,{query,viewport:{width:1280,height:720}});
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
    const {copasPNOA,ejesPNOA,alturasLidar,olivosSIGPAC}=scene.getObjectByName('props').userData.counts;
    return {quality:render.level,ratio:render.pixelRatio,copasPNOA,ejesPNOA,alturasLidar,olivosSIGPAC,
      signs:facade3d.stats.signs, atlasPanels:facade3d.stats.atlasPanels,
      parkingExcluded:scene.getObjectByName('parked-cars')?.userData.reserved, gates:gateAddresses?.size, matched:facade3d?.stats?.surveyed,
      gateDistance50:offsets[Math.floor(offsets.length/2)],gateDistanceMax:offsets.at(-1),
      distance50:errors[Math.floor(errors.length/2)],distanceMax:errors.at(-1),
      roofs:[...blds.tiles.values()].filter(t=>t.near && t.t.roofReady?.value).length};
  });
  const result={gpu,precompilar,load:G.loadMs,stats,routes:{}};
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
  for(let pass=0; pass<(locales||vegetacion||catastro?2:1); pass++) for(const [id,cam] of Object.entries(routes)){
    const name=locales||vegetacion||catastro ? id+pass : id;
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
      const maxMs=Math.max(...intervals);
      return {ms:(end-frames[0])/n,p95:quant(intervals,.95),maxMs,peakFrame:intervals.indexOf(maxMs),
        long:intervals.filter(d=>d>50).length,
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
