"""Separate loopback Assembly app; Memory owns storage and DSH owns prompting."""
import json
import sys
import secrets
import time
from urllib.error import HTTPError, URLError
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'memory'))
from memory_place import public_place
from ppis.versions import read_version
VERSION=read_version('ppis')
from urllib.request import Request,build_opener,ProxyHandler
from http.server import HTTPServer,BaseHTTPRequestHandler
from assemble import assemble, assemble_public, model_token_counter
TOKEN=Path(__file__).resolve().parents[2]/'.private/ppis/service-token'
HTTP=build_opener(ProxyHandler({}))

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_POST(self):
        if self.headers.get('Host')!='127.0.0.1:3093' or self.headers.get('Origin'):
            return self.reply(403,{'error':'Local application requests only'})
        if not secrets.compare_digest(self.headers.get('Authorization',''),'Bearer '+self.server.token):
            return self.reply(401,{'error':'Authentication required'})
        started = time.monotonic()
        stage = 'request validation'
        try:
            if self.path=='/health':
                request=Request('http://127.0.0.1:3092/health',data=b'{}',headers={'Authorization':'Bearer '+self.server.token,'Content-Type':'application/json'})
                stage = 'memory health'
                with HTTP.open(request,timeout=3) as response:health=json.load(response)
                return self.reply(200,{'service':'assembly','version':VERSION,'status':'ok' if health.get('status')=='ok' else 'unavailable'})
            if self.path!='/assemble':return self.reply(404,{'error':'Unknown operation'})
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=1048576:raise ValueError('Invalid size')
            args=json.loads(self.rfile.read(size))
            context=args['context']
            context['place']='public' if public_place(context) else 'private'
            if context.get('destination')!='local' and not (context.get('destination')=='cloud' and context['place']=='public'):
                return self.reply(403,{'error':'Public memory required for cloud destination'})
            private=context.get('interlocutor')=='owner' and context.get('source_platform')!='qq' and not context.get('qq_chat') and not context.get('qq_owner') and not str(context.get('conversation','')).startswith(('qq:','onebot-'))
            people=args.get('people_budget',0) if private else 0
            if type(people) is not int or not 0<=people<=1400:raise ValueError('Invalid people and facts allowance')
            context['people_facts_private']=people>0
            request=Request('http://127.0.0.1:3092/recall',data=json.dumps(args).encode(),
                headers={'Authorization':'Bearer '+self.server.token,'Content-Type':'application/json'})
            stage = 'memory recall'
            with HTTP.open(request,timeout=15) as response:selection=json.load(response)
            stage = 'memory assembly'
            result=assemble_public(selection,model_token_counter(args.get('tokenizer_origin'))) if context.get('place')=='public' else assemble(selection,args.get('budget',8000),args.get('critical_budget',8000),args.get('learned_budget',3000),args.get('mood_budget',0),args.get('preview_budget',0) if args['context'].get('interlocutor')=='owner' and args['context'].get('source_platform')!='qq' and not args['context'].get('qq_chat') and not args['context'].get('qq_owner') and not str(args['context'].get('conversation','')).startswith('onebot-') else 0,args.get('correction_budget',0) if args['context'].get('interlocutor')=='owner' and args['context'].get('source_platform')!='qq' and not args['context'].get('qq_chat') and not args['context'].get('qq_owner') and not str(args['context'].get('conversation','')).startswith('onebot-') else 0,people_budget=people)
            self.reply(200,result)
        except Exception as error:
            cause = error.reason if isinstance(error, URLError) else error
            if isinstance(error, HTTPError):
                reason = f'HTTP {error.code}'
            elif isinstance(cause, TimeoutError):
                reason = 'timeout'
            else:
                reason = type(cause).__name__
            elapsed = round((time.monotonic() - started) * 1000)
            self.reply(503, {'error': f'Assembly unavailable; required memory was not delivered ({stage}, {reason}, {elapsed} ms)'})
    def reply(self,status,value):
        body=json.dumps(value,ensure_ascii=False).encode();self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)

if __name__=='__main__':
    token=TOKEN.read_text(encoding='utf-8').strip()
    server=HTTPServer(('127.0.0.1',3093),Handler);server.token=token
    print('PPIS Assembly on 127.0.0.1:3093. Keep this console open.',flush=True)
    try:server.serve_forever()
    finally:server.server_close()
