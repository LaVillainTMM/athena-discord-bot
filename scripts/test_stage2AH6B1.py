import sys,tempfile,time,unittest
from pathlib import Path
from urllib.error import HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopRemember import LoginStore,remember,restore,device_id

API='https://example.org'
KEY='athena_registered_'+'a'*24+'.'+'b'*64
HASH='c'*64
OWNER='owner-uid'
DISCORD='1'*18
def grant(access='access-token-1'):
    return {'accessToken':access,'refreshToken':'refresh-token-1',
            'expiresAt':int(time.time()*1000)+3600000}

class PersistentSession(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store=LoginStore(self.tmp.name,API,KEY,lambda raw,e:e+raw,
            lambda raw,e:raw[len(e):] if raw.startswith(e) else b'')
        self.revoked=False
        self.other=False
        self.calls=[]
    def request(self,url,data=None,token=None):
        self.calls.append((url.rsplit('/',1)[-1],data and data.get('action')))
        if url.endswith('/me'):
            if token==KEY and self.revoked:
                raise HTTPError(url,403,'Forbidden',{},None)
            result={'athenaUserId': 'wrong' if self.other and token!=KEY else OWNER,
                    'discordId':DISCORD,'device':None}
            if token==KEY:
                result['device']={'id':device_id(KEY),'platform':'windows','profile':'desktop','scopes':['desktop_actions']}
            return result
        if data['action']=='refresh':
            return grant('access-token-2')
        return {'id':device_id(KEY),'status':'remembered'}
    def save(self):
        return remember(API,self.request,KEY,self.store,grant(),HASH)
    def test_restore_without_browser(self):
        self.save()
        self.assertEqual(restore(API,self.request,KEY,self.store,HASH).current(),'access-token-1')
        self.assertNotIn(('device-session','refresh'),self.calls)
    def test_rotated_grant_persisted(self):
        s=self.save()
        s.value['expiresAt']=1
        s.store.save(s.value)
        self.assertEqual(restore(API,self.request,KEY,self.store,HASH).current(),'access-token-2')
        self.assertEqual(self.store.load()['accessToken'],'access-token-2')
    def test_revoked_and_other_hardware_denied(self):
        self.save()
        with self.assertRaises(PermissionError):
            restore(API,self.request,KEY,self.store,'d'*64)
        self.revoked=True
        with self.assertRaises(HTTPError):
            restore(API,self.request,KEY,self.store,HASH)
    def test_wrong_owner_denied(self):
        self.other=True
        with self.assertRaises(PermissionError): self.save()
        self.assertIsNone(self.store.load())
    def test_logout_removes_cache(self):
        self.save()
        self.store.forget()
        self.assertIsNone(restore(API,self.request,KEY,self.store,HASH))
    def test_unremembered_does_not_restore(self):
        self.assertIsNone(restore(API,self.request,KEY,self.store,HASH))

if __name__=='__main__': unittest.main()
