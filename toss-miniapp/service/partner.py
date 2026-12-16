"""Partner APIs are disabled on the private test servers."""
import hashlib
import hmac
import json
import os
import secrets
import ssl
import time
import urllib.request

BASE='https://apps-in-toss-api.toss.im/api-partner/v1/apps-in-toss'
PRODUCTS={'jobfit','voice','ptdiary','thinkstep'}
REPLIT={'jobfit':'https://naeilfit.aiatena.com','thinkstep':'https://think-steps.com'}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def post(url,data,headers,context,timeout=10):
    req=urllib.request.Request(url,json.dumps(data).encode(),{'Content-Type':'application/json',**headers})
    opener=urllib.request.build_opener(NoRedirect(),urllib.request.HTTPSHandler(context=context))
    with opener.open(req,timeout=timeout) as response:
        return json.loads(response.read(200000))

def authorize(app,code,order_id=None):
    if app not in PRODUCTS or not isinstance(code,str) or not code:
        raise PermissionError()
    ctx=ssl.create_default_context()
    ctx.load_cert_chain(os.environ[app.upper()+'_CERT'],os.environ[app.upper()+'_KEY'])
    reply=post(BASE+'/users/anon-key/exchange',{'code':code},{},ctx)
    if reply.get('resultType')!='SUCCESS' or not reply.get('success',{}).get('anonKey'):
        raise PermissionError()
    anon=reply['success']['anonKey']
    if order_id is not None:
        sku=os.environ[app.upper()+'_SKU']
        status=post(BASE+'/order/get-order-status',{'orderId':order_id},{'x-anon-key':anon},ctx)
        if not payable(status,order_id,sku):
            raise PermissionError()
    return hashlib.sha256((app+':'+anon).encode()).hexdigest()

def payable(reply,order_id,sku):
    r=reply.get('success') or {}
    return bool(sku and order_id and reply.get('resultType')=='SUCCESS'
        and r.get('orderId')==order_id and r.get('sku')==sku
        and r.get('purchaserMatched') is True
        and r.get('status') in {'PAYMENT_COMPLETED','PURCHASED'})

def bridge(app,data):
    key=os.environ[app.upper()+'_BRIDGE_SECRET']
    if len(key)<32:
        raise PermissionError()
    payload=json.dumps(data,ensure_ascii=False,separators=(',',':'))
    ts=str(int(time.time()*1000))
    nonce=secrets.token_hex(16)
    sign=hmac.new(key.encode(),'\n'.join((app,ts,nonce,payload)).encode(),hashlib.sha256).hexdigest()
    return post(REPLIT[app]+'/api/toss/v1',{'payload':payload},
        {'X-At-Timestamp':ts,'X-At-Nonce':nonce,'X-At-Signature':sign},ssl.create_default_context(),75)
