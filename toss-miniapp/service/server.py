"""Private trial. Never log request bodies, model output or personal identifiers."""
import json
import os
import re
import ssl
import time
import urllib.request
from threading import BoundedSemaphore
import psycopg
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from partner import authorize,bridge,PRODUCTS
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
trial=os.getenv('PRIVATE_TRIAL')=='1'
if not trial:
    app.add_middleware(CORSMiddleware,allow_origins=['https://atena-'+p+'.apps.tossmini.com' for p in PRODUCTS],
                       allow_methods=['POST'],allow_headers=['Content-Type'])
capacity = BoundedSemaphore(1)
MODEL = 'qwen2.5:1.5b'
prompts = {
    'voice': '고객센터에 보내는 짧고 정중한 한국어 문의문을 작성하세요. 원문의 사실과 요청만 사용하고 법률 판단, 금액, 날짜를 추가하지 마세요. 문의문만 출력하세요.',
    'ptdiary': '운동한 날과 식사 메모를 남긴 날 중 더 많이 기록한 항목을 고르세요. 운동이면 exercise, 식사이면 meal, 같으면 equal 한 단어만 출력하세요.'
}

class Input(BaseModel):
    text: str = Field(min_length=4, max_length=1600)
    consent: bool

@app.get('/health')
def health():
    with psycopg.connect(os.getenv('TOSS_DATABASE_URL', '')) as db:
        db.execute('SELECT 1')
    return {'status':'ok'}

def generate(product: str, data: Input):
    if product not in prompts or not data.consent or not data.text.strip():
        raise HTTPException(400)
    if product == 'ptdiary':
        match = re.fullmatch(r'최근 7일 운동한 날 ([0-7])일, 총 운동 ([0-9]{1,5})분, 식사 메모를 남긴 날 ([0-7])일',data.text)
        if not match:
            raise HTTPException(400)
        days, minutes, meals = map(int, match.groups())
        if not days <= minutes <= days*1440:
            raise HTTPException(400)
    if not capacity.acquire(blocking=False):
        raise HTTPException(429)
    started = time.monotonic()
    try:
        payload = {'model': MODEL, 'system': prompts[product], 'stream':False,
                   'prompt':json.dumps({'기록':data.text},ensure_ascii=False),
                   'options':{'temperature':0.1,'num_predict':180,'num_ctx':2048,'num_thread':4}}
        request = urllib.request.Request(os.environ['MODEL_URL'], json.dumps(payload,ensure_ascii=False).encode(),
                                         {'Content-Type':'application/json'})
        with urllib.request.urlopen(request, timeout=85, context=ssl.create_default_context(cafile=os.environ['MODEL_CA'])) as res:
            result = json.load(res)
        text = result['response'].strip()
        if not result.get('done') or not text or result.get('done_reason') == 'length':
            raise ValueError('incomplete response')
        fallback = False
        if product == 'ptdiary':
            expected = 'exercise' if days>meals else 'meal' if days<meals else 'equal'
            fallback = text.lower()!=expected
            first = expected if fallback else text.lower()
            activity=f'{days}일 동안 총 {minutes}분 운동했어요.' if days else '운동 기록은 0일, 총 0분이에요.'
            food=f'식사 메모를 남긴 날은 {meals}일이에요.'
            text='최근 7일간 '+(' '.join([food,activity]) if first=='meal' else ' '.join([activity,food]))
        ms = round((time.monotonic()-started)*1000)
        with psycopg.connect(os.getenv('TOSS_DATABASE_URL', '')) as db:
            db.execute('INSERT INTO performance(product,ms,tokens) VALUES(%s,%s,%s)',(product,ms,result['eval_count']))
        return {'text':text,'generated':not fallback,'fallback':fallback,'ms':ms,'tokens':result['eval_count']}
    except Exception:
        raise HTTPException(503, '분석을 완료하지 못했습니다.') from None
    finally:
        capacity.release()

@app.post('/v1/{product}/{op}')
def service(product:str,op:str,body:dict):
    if product not in PRODUCTS:
        raise HTTPException(404)
    try:
        if product=='thinkstep' and op in ('questions','score'):
            if not trial:
                authorize(product,body.get('code'))
            return bridge(product,{'op':op,'grade':body.get('grade'),'answers':body.get('answers')})
        if product=='thinkstep' or op!='generate' or body.get('consent') is not True:
            raise HTTPException(400)
        if product=='jobfit':
            if not all(isinstance(body.get(k),str) and 4<=len(body[k].strip())<=6000 for k in ['job','cv']):
                raise HTTPException(400)
            def result():
                return bridge(product,{'op':op,'job':body['job'],'cv':body['cv']})
        else:
            if not isinstance(body.get('text'),str) or not 4<=len(body['text'].strip())<=1600:
                raise HTTPException(400)
            def result():
                return generate(product,Input(text=body['text'],consent=True))
        if trial:
            if body.get('orderId'):
                raise HTTPException(403)
            return result()
        order=body.get('orderId')
        if not isinstance(order,str) or not 1<=len(order)<=200:
            raise HTTPException(403)
        owner=authorize(product,body.get('code'),order)
        with psycopg.connect(os.getenv('TOSS_DATABASE_URL', '')) as db:
            db.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))',(product+':'+order,))
            row=db.execute('SELECT owner, report FROM grants WHERE product=%s AND ordering=%s',(product,order)).fetchone()
            if row:
                if row[0]!=owner:
                    raise PermissionError()
                return {'generated':True,'text':row[1]}
            report=result()
            if not report.get('text'):
                raise HTTPException(503)
            db.execute('INSERT INTO grants(product,ordering,owner,report) VALUES(%s,%s,%s,%s)',(product,order,owner,report['text']))
            return report
    except HTTPException:
        raise
    except PermissionError:
        raise HTTPException(403) from None
    except Exception:
        raise HTTPException(503) from None
