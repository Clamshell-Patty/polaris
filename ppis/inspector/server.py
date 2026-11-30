"""Owner Inspector: separate process, native storage and exact approved previews."""
import json
import secrets
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from ppis.versions import read_version
VERSION=read_version('ppis')
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'memory'))
from runtime import open_owner_store
from native_documents import NativeDocuments
from changes import DocumentChanges
from cloud_policy import preview_cloud_policy

ORIGIN='http://127.0.0.1:3094'
DESKTOP = '--desktop' in sys.argv

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def reply(self,status,value,html=False,cookie=False):
        body=value if html else json.dumps(value,ensure_ascii=False,default=str).encode()
        self.send_response(status)
        self.send_header('Content-Type','text/html; charset=utf-8' if html else 'application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        ancestors = 'https://polaris.local' if DESKTOP else "'none'"
        self.send_header('Content-Security-Policy',f"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors {ancestors}; base-uri 'none'")
        if cookie:self.send_header('Set-Cookie','ppis='+self.server.cookie+'; HttpOnly; SameSite=Strict; Path=/')
        self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def do_GET(self):
        if self.headers.get('Host')!=ORIGIN.split('//')[1] or self.path!='/':
            return self.reply(404,{'error':'Not found'})
        self.reply(200,Path(__file__).with_name('index.html').read_text(encoding='utf-8').replace('{{PPIS_VERSION}}',VERSION).encode('utf-8'),html=True)
    def do_POST(self):
        if self.headers.get('Host')!=ORIGIN.split('//')[1] or self.headers.get('Origin')!=ORIGIN:
            return self.reply(403,{'error':'Open the local Inspector'})
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=1048576:raise ValueError('Request too large')
            args=json.loads(self.rfile.read(size))
            if self.path=='/login':
                if not secrets.compare_digest(str(args.get('key','')),self.server.key):
                    return self.reply(401,{'error':'Use the Inspector launcher'})
                return self.reply(200,{'ok':True},cookie=True)
            cookies=dict(part.strip().split('=',1) for part in self.headers.get('Cookie','').split(';') if '=' in part)
            authenticated = (self.headers.get('Authorization','') == 'Bearer '+self.server.key) if DESKTOP else secrets.compare_digest(cookies.get('ppis',''),self.server.cookie)
            if not authenticated:
                return self.reply(401,{'error':'Use the Inspector launcher'})
            if self.path=='/documents':
                documents=self.server.reader.list()
                if args.get('scope')=='public':
                    documents=[slug for slug in documents if any('ppis.scope:public' in s.get('tags', [])
                               for s in (self.server.reader.read(slug)[1] or {}).get('sections', []))]
                result={'documents':documents}
            elif self.path=='/read':
                revision,content=self.server.reader.read(args['slug']);result={'revision':revision,'content':content}
            elif self.path=='/history':result=self.server.reader.history(args['slug'],args.get('offset',0))
            elif self.path=='/revision':result=self.server.reader.read_revision(args['slug'],args['revision'])
            elif self.path=='/privacy-preview':result=preview_cloud_policy(self.server.changes,self.server.reader,args)
            elif self.path=='/scope-preview':
                result=self.server.changes.preview_scope(args['slug'],args['sid'],args['revision'],args['scope'])
            elif self.path=='/preview':result=self.server.changes.preview(args['slug'],args['intent'],args.get('body'),expected_revision=args.get('expected_revision'))
            elif self.path=='/approve':
                saved=self.server.changes.commit_approved(args['token']);result={'saved':True,'revision':saved['_id']}
            elif self.path=='/discard':self.server.changes.discard(args['token']);result={'discarded':True}
            else:return self.reply(404,{'error':'Unknown action'})
            self.reply(200,result)
        except Exception:
            self.reply(409,{'error':'Operation failed or preview expired. Refresh and review again; no success claimed.'})

if __name__=='__main__':
    store=open_owner_store()
    server=HTTPServer(('127.0.0.1',0 if DESKTOP else 3094),Handler)
    ORIGIN='http://127.0.0.1:'+str(server.server_port)
    server.key=secrets.token_urlsafe(48);server.cookie=secrets.token_urlsafe(48)
    server.reader=NativeDocuments(store,'polaris');server.changes=DocumentChanges(store,'polaris')
    if DESKTOP:
        import threading
        threading.Thread(target=lambda: (sys.stdin.buffer.read(), server.shutdown()),daemon=True).start()
        print(ORIGIN+'/#desktop='+server.key,flush=True)
    else:
        print('PPIS Inspector on 127.0.0.1:3094. Approval is required for each edit.',flush=True)
        webbrowser.open(ORIGIN+'/#'+server.key)
    try:server.serve_forever()
    finally:server.server_close();store.close()
