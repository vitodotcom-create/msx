import sys,json;sys.path.insert(0,'tools');sys.argv=['x']
import scores as s
from datetime import datetime,timedelta
now=datetime.now(s.TZ);d=json.load(open('lb.json'))
ev=s.events({(now+timedelta(days=x)).strftime("%Y%m%d") for x in(-1,0,1,2)})
o,l=s.update(d,ev,now,d.get('listAt') or 0);print('\n'.join('LOG '+x for x in l))
for i in o: print('T',i.get('src','site'),'|',i.get('titleHeader'),'|',i['title'],'|',i['titleFooter'],'|',(i.get('image')or'').split('/')[-1])
import urllib.request
for n,u in {v[0]:v[1] for v in s.NAMES['leagues'].values()}.items():
    try: urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=8).read(10)
    except Exception as e: print('IMG',n,u,e)
