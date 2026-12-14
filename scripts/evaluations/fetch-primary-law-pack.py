import json,re,hashlib,urllib.request,html,sys
from pathlib import Path
from html.parser import HTMLParser
class Parser(HTMLParser):
 def __init__(self):super().__init__();self.parts=[];self.ids=[];self.skip=0
 def handle_starttag(self,tag,attrs):
  if tag in ['script','style']:self.skip+=1
  attrs=dict(attrs)
  if attrs.get('id'):self.ids.append(attrs['id'])
 def handle_endtag(self,tag):
  if tag in ['script','style']:self.skip=max(0,self.skip-1)
 def handle_data(self,data):
  if not self.skip and data.strip():self.parts.append(data.strip())
root=Path(sys.argv[1] if len(sys.argv)>1 else '.runtime/primary-knowledge');root.mkdir(parents=True,exist_ok=True)
urls=[('construction','https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1032149041'),('inspection','https://www.law.go.kr/LSW/admRulLsInfoR.do?admRulSeq=2100000284032')]
manifest=[]
for name,url in urls:
 with urllib.request.urlopen(url,timeout=60) as response:raw=response.read()
 (root/(name+'-law.html')).write_bytes(raw);parser=Parser();parser.feed(raw.decode('utf8'))
 text='\n'.join(parser.parts);(root/(name+'-law.txt')).write_text(text)
 matches=parser.ids[:20]
 manifest.append({'name':name,'url':url,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'textChars':len(text),'containers':matches,'article101':text.find('제101조의2'),'article100':text.find('제100조')})
(root/'law-downloads.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2));print(json.dumps(manifest,ensure_ascii=False))
