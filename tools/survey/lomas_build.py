# compiles obs.py (python literals) -> public/data/survey/lomas.json
import json,os,ast
O={'version':1,'buildings':{},'parcels':{},'streets':{}}
src=open('obs.py').read()
ns={}; exec(src,ns)
for e in ns['B']:
  e=dict(e); ids=e.pop('id'); ids=ids if isinstance(ids,list) else [ids]
  for i in ids: O['buildings'].setdefault(i,{}).update(e)
for e in ns['P']:
  e=dict(e); ids=e.pop('id'); ids=ids if isinstance(ids,list) else [ids]
  for i in ids: O['parcels'].setdefault(i,{}).update(e)
O['streets']=ns['S']
os.makedirs('/home/user/palomaresim/public/data/survey',exist_ok=True)
json.dump(O,open('/home/user/palomaresim/public/data/survey/lomas.json','w'),ensure_ascii=False,indent=1)
print(len(O['buildings']),'bldgs',len(O['parcels']),'parcels',len(O['streets']),'streets')
