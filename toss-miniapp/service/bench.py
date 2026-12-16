import json, time, urllib.request, datetime, os, re
samples = {
    'voice': '어제 주문한 유리컵이 깨진 채로 도착했습니다. 교환이 가능한지 문의합니다.',
    'ptdiary': '최근 7일 운동한 날 3일, 총 운동 90분, 식사 메모를 남긴 날 4일'
}
for product,sample in samples.items():
    start=time.monotonic()
    entry={'time':datetime.datetime.now(datetime.timezone.utc).isoformat(),'app':product,'ok':False}
    try:
        req=urllib.request.Request('http://127.0.0.1:8080/v1/'+product+'/generate',
            json.dumps({'text':sample,'consent':True}).encode(),{'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=95) as response:
            out=json.load(response)
        entry.update(ok=True,tokens=out['tokens'],model_ms=out['ms'])
        entry['sample']=out['text']
        entry['fallback']=out.get('fallback',False)
        entry['keywords']=all(k in out['text'] for k in (['교환','유리'] if product=='voice' else ['90','3','4']))
    except Exception as e:
        entry['error']=type(e).__name__
    entry['total_ms']=round((time.monotonic()-start)*1000)
    with open('/var/lib/atena/bench.jsonl','a') as f:
        f.write(json.dumps(entry,ensure_ascii=False)+'\n')
        f.flush()
        os.fsync(f.fileno())
