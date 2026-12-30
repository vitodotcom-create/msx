import sys,json,re,base64,gzip,urllib.request
sys.path.insert(0,'tools');sys.argv=['x']
import scores as s
from datetime import datetime,timedelta
from collections import Counter,defaultdict
now=datetime.now(s.TZ); raw={}
d=datetime(2026,12,6)
while d<datetime(2027,1,3):
    q=d.strftime('%Y%m%d'); d+=timedelta(days=1)
    try: j=json.loads(urllib.request.urlopen(urllib.request.Request(s.API+q,headers={"User-Agent":"Mozilla/5.0"}),timeout=40).read())
    except Exception as e: print('ERR',q,e); continue
    if not raw: print('KEYS',list(j),[ (l.get('id'),l.get('name')) for l in j.get('leagues',[])][:5]); print('EV0',json.dumps(j['events'][0])[:1500])
    for x in j['events']: raw[x['id']]=x
E=[]
for x in raw.values():
    c=x['competitions'][0];t={k['homeAway']:k['team'] for k in c['competitors']}
    if len(t)<2: continue
    E.append({'ts':datetime.fromisoformat(x['date'].replace('Z','+00:00')).timestamp(),'home':t['home']['displayName'],'away':t['away']['displayName'],'hid':t['home'].get('id'),'aid':t['away'].get('id'),'lid':(re.search(r'~l:(\d+)',x.get('uid','')) or [0,'?'])[1],'slug':(x.get('season') or {}).get('slug'),'alt':(c.get('altGameNote') or '')})
byt=defaultdict(list)
for e in E: byt[int(e['ts']//900)].append(e)
teams=defaultdict(Counter);lg=defaultdict(Counter);en={};n=0;hit=set()
for ti,h,img,w in json.load(open('rows.json')):
    k=s.kickoff(w,now)
    if not k: continue
    c=[e for z in(-1,0,1) for e in byt[int(k//900)+z]]
    e=s.find({'title':ti,'ts':k},c,now)
    if not e: continue
    n+=1;a,_,b=ti.partition(' — ');teams[e['hid']][a]+=1;teams[e['aid']][b]+=1;en[e['hid']]=e['home'];en[e['aid']]=e['away'];lg[e['lid']][(h,img)]+=1
tot=Counter(e['lid'] for e in E);ex={}
for e in E: ex.setdefault(e['lid'],[e['home'],e['away'],e['slug'],e['alt']])
out={'teams':{k:[v.most_common(1)[0][0],en[k],sum(v.values()),len(v)] for k,v in teams.items()},'lg':{k:[[list(a),b] for a,b in v.most_common(3)]+[tot[k]] for k,v in lg.items()},'other':{k:[v,ex[k]] for k,v in tot.items() if k not in lg}}
print('N',n,len(E));z=base64.b64encode(gzip.compress(json.dumps(out,ensure_ascii=False).encode())).decode()
for i in range(0,len(z),3000): print('DATA',z[i:i+3000])
