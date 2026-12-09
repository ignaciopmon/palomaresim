import json,os,re,collections,math
from zones import *
OUT='/home/user/palomaresim/public/data/survey/resto.json'
obs=json.load(open('obs.json')) if os.path.exists('obs.json') else {}
# vistas con panorama por zona
seen=collections.Counter()
SH={'s':json.load(open('shots.json')),'p':json.load(open('poli.json')),'t':json.load(open('targets1.json')),'u':json.load(open('targets2.json')),'v':json.load(open('targets3.json')),'w':json.load(open('targets4.json'))}
for l in open('cap.log'):
    p=l.split()
    if len(p)<3 or p[0] not in SH or 'SIN' in l or 'ERROR' in l: continue
    if 'PANORAMA' not in l: continue
    t=SH[p[0]][int(p[1])]
    if p[0]=='s': zk=t['zone']
    elif p[0]=='p': zk='poligono'
    else:
        import math
        from scipy.spatial import cKDTree as _K
        i=t.get('id')
        if i and i in Z: zk=Z[i]
        else:
            best=min(C,key=lambda b:(C[b][0]-t['x'])**2+(C[b][1]-t['z'])**2); zk=Z[best]
    seen[zk]+=1
# roads per zone
ids=list(C);P=np.array([C[i] for i in ids]);tb=cKDTree(P)
rz=collections.defaultdict(collections.Counter)
for r in d['roads']:
    if not r['n']: continue
    for q in r['p']:
        dd,j=tb.query(q)
        if dd<60 and not incasco(*q): rz[r['n']][Z[ids[j]]]+=1
zr=collections.defaultdict(list)
for n,c in rz.items():
    z,k=c.most_common(1)[0]
    if k>=2: zr[z].append(n)
zones={}
for zk in sorted(set(Z.values())):
    pts=[C[i] for i in Z if Z[i]==zk]
    o=obs.get('zones',{}).get(zk,{})
    zones[zk]=dict(name=o.get('name',zk),kind=o.get('kind','mixto'),
        bbox=[round(min(p[0] for p in pts)),round(min(p[1] for p in pts)),round(max(p[0] for p in pts)),round(max(p[1] for p in pts))],
        roads=sorted(zr.get(zk,[])),seen=seen.get(zk,0),note=o.get('note',''),buildings=len(pts))
res=dict(version=1,zones=zones,buildingZone=dict(sorted(Z.items())),profiles=obs.get('profiles',{}),streets=obs.get('streets',{}),buildings=obs.get('buildings',{}))
# validate colors
bad=[]
def walk(v,path):
    if isinstance(v,str) and v.startswith('#') and not re.fullmatch(r'#[0-9a-f]{6}',v): bad.append((path,v))
    elif isinstance(v,dict): [walk(x,path+'/'+k) for k,x in v.items()]
    elif isinstance(v,list): [walk(x,path) for x in v]
walk(res,'')
if bad: print('BAD COLORS',bad); raise SystemExit(1)
s=json.dumps(res,ensure_ascii=False,indent=1)
s=re.sub(r'\[\s+("[^"\n]*"|[\d.\-]+|null|true|false),\s+([\d.\-]+)\s+\]',r'[\1, \2]',s)
open(OUT,'w').write(s); json.loads(open(OUT).read())
print('ok',len(zones),'zones',len(res['buildings']),'fichas',len(res['profiles']),'profiles')
