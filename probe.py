import sys,json,re;sys.path.insert(0,'tools');sys.argv=['x']
import scores as s
from datetime import datetime,timedelta
now=datetime.now(s.TZ);d=json.load(open('lb.json'))
ev=s.events({(now+timedelta(days=x)).strftime("%Y%m%d") for x in range(-7,3)})
o,l=s.update(d,ev,now,d.get('listAt') or 0)
for i in o: print('T',i.get('src','site'),'|',i.get('titleHeader'),'|',i['title'],'|',i['titleFooter'])
c=dict(ok=0,bad=0,no=0)
for r in json.load(open('rows.json')):
    r['ts']=int(s.kickoff(r['when'],now));e=s.find(r,ev,now);sc=re.search(r'(\d+) : (\d+)',r['live'])
    k='no' if not e else 'bad' if sc and e['state']=='post' and (int(sc[1])>int(e['hs']) or int(sc[2])>int(e['as'])) else 'ok'
    c[k]+=1
    if k=='bad': print('BAD',r,e)
print('TOTAL',c)
