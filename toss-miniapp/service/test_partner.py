import unittest
from partner import payable, authorize,bridge
from unittest.mock import patch
import os,hashlib,hmac,json

class Check(unittest.TestCase):
    def test_grant(self):
        data={'sku':'s','orderId':'o','status':'PAYMENT_COMPLETED','purchaserMatched':True}
        def can(**change):
            return payable({'resultType':'SUCCESS','success':{**data,**change}},'o','s')
        self.assertTrue(can())
        self.assertTrue(can(status='PURCHASED'))
        for status in ('REFUNDED','FAILED','ORDER_IN_PROGRESS','MINIAPP_MISMATCH','ERROR','NOT_FOUND'):
            self.assertFalse(can(status=status))
        for field in data:
            self.assertFalse(can(**{field:None}))
        self.assertFalse(can(orderId='other'))
        self.assertFalse(can(sku='x'))
        self.assertFalse(payable({'resultType':'FAIL','success':data},'o','s'))
    def test_no_auth(self):
        with self.assertRaises(PermissionError):
            authorize('voice','')
    @patch.dict(os.environ,{'JOBFIT_BRIDGE_SECRET':'x'*32})
    @patch('partner.post')
    def test_signature(self,send):
        bridge('jobfit',{'op':'generate','job':'서비스'})
        url,data,h,*_=send.call_args.args
        self.assertEqual(url,'https://naeilfit.aiatena.com/api/toss/v1')
        raw='\n'.join(['jobfit',h['X-At-Timestamp'],h['X-At-Nonce'],data['payload']])
        self.assertEqual(h['X-At-Signature'],hmac.new(b'x'*32,raw.encode(),hashlib.sha256).hexdigest())
if __name__=='__main__':
    unittest.main()
