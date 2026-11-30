"""Authenticated loopback Memory application. No model or agent loop."""
import json
import sys
import os
import secrets
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from ppis.versions import read_version
VERSION=read_version('ppis')
from runtime import open_owner_store
from native_documents import NativeDocuments
from changes import DocumentChanges
from datetime import date
from fading import UsageDates
from dream_runs import DreamRuns
from recall import Recall
from notebook import Notebook, PREFIX as NOTEBOOK_PREFIX
from memory_place import public_place
from public_writes import PublicWrites

ROOT = Path(__file__).resolve().parents[2]
TOKEN = ROOT / '.private/ppis/service-token'

class MemoryServer(HTTPServer):
    def __init__(self, address, store, token, settings=None):
        super().__init__(address, Handler)
        self.store, self.token = store, token
        self.documents = NativeDocuments(store, 'polaris')
        self.changes = DocumentChanges(store, 'polaris', author='dsh:model-standing-owner-authorization')
        self.recall = Recall(store, 'polaris')
        self.public_writes = PublicWrites(store, 'polaris', ROOT / '.private/ppis/public-write-limits.sqlite3')
        self.usage = None
        if settings is not None:
            try:
                config = json.loads(settings.read_text(encoding='utf-8-sig'))
                if config.get('enabled') is True and config.get('fadingSince'):
                    self.usage = UsageDates(settings.with_name('usage-dates.sqlite3'),date.fromisoformat(config['fadingSince']))
            except (FileNotFoundError,ValueError,TypeError):
                pass
        self.dreams = DreamRuns(store, 'polaris', ROOT / '.private/learning-pilot/dream-runs',usage=self.usage)

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # No memory bodies, URLs or authorization tokens in access logs.

    def do_POST(self):
        if self.headers.get('Host') != '127.0.0.1:3092' or self.headers.get('Origin'):
            return self.reply(403, {'error':'Use the authenticated local application'})
        if not secrets.compare_digest(self.headers.get('Authorization',''), 'Bearer '+self.server.token):
            return self.reply(401, {'error':'Authentication required'})
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0 < size <= 1048576:
                return self.reply(413, {'error':'Invalid request size'})
            args=json.loads(self.rfile.read(size))
            if not isinstance(args,dict):raise ValueError('Request object required')
            if self.path in ('/recall','/fetch','/review','/review/check'):
                context=args['context']
                context['place']='public' if public_place(context) else 'private'
            if self.path=='/health':
                self.server.store.ping()
                result={'status':'ok','database':'polaris_owner','version':VERSION}
            elif self.path=='/documents':
                result={'documents':self.server.documents.list()}
            elif self.path=='/read':
                revision,content=self.server.documents.read(args['slug'])
                result={'revision':revision,'content':content}
            elif self.path=='/recall':
                result=self.server.recall.select(args['context'],args.get('query',''),args.get('explicit',False),retained=args.get('retained',[]))
                if args.get('explicit') is True:
                    notebook=Notebook(self.server.store, ROOT / '.private/ppis')
                    if notebook.enabled:
                        result['notebook_matches']=notebook.search(args['context'],args.get('query',''))
            elif self.path=='/fetch':
                ref=args['ref']
                if not isinstance(ref,str) or len(ref)>512:raise ValueError('Invalid ref')
                notebook=Notebook(self.server.store, ROOT / '.private/ppis')
                if notebook.enabled and ref.startswith(NOTEBOOK_PREFIX):
                    record=notebook.fetch(args['context'],ref)
                    result={'found':record is not None,'record':record}
                else:
                    rows=self.server.recall.select(args['context'],explicit=True,refs=[ref])['requested']
                    result={'found':bool(rows),'record':rows[0] if rows else None}
                    if rows and args.get('explicit_read') is True and self.server.usage:
                        self.server.usage.note([ref],read=True)
            elif self.path=='/public/write':
                try:result=self.server.public_writes.write(args)
                except ValueError as error:return self.reply(400,{'error':str(error)})
            elif self.path=='/usage/shown':
                refs=args['refs']
                if not isinstance(refs,list):
                    raise ValueError('Expected delivered references')
                if self.server.usage:
                    self.server.usage.note(refs)
                result={'ok':True}
            elif self.path=='/review/check':
                context=args['context']
                if context.get('place')!='private' or context.get('destination')!='local' or context.get('interlocutor')!='owner' or context.get('source_platform'):
                    raise ValueError('Private owner review required')
                original=args['tiers']
                if not isinstance(original,dict) or len(original)>4096:
                    raise ValueError('Invalid candidate set')
                rows=self.server.recall.select(args['context'],explicit=True,review=True)['matches']
                current={r['ref']:r['tier'] for r in rows}
                moves=[]; exceptions=[]
                for ref,old in original.items():
                    if ref in current:
                        if old!=current[ref]:
                            moves.append({'ref':ref,'from':old,'to':current[ref]})
                        continue
                    slug,_,sid=ref.partition('#')
                    if not slug.startswith('ppis-') or not sid:raise ValueError('Invalid review ref')
                    _,doc=self.server.documents.read(slug)
                    sections=(doc or {}).get('sections',[])
                    section=next((s for s in sections if s['sid']==sid),None)
                    state=('superseded' if any(s.get('corrects')==sid for s in sections) else 'missing' if not section else
                           'archived' if 'ppis.archived' in section.get('tags',[]) else 'no longer eligible')
                    exceptions.append({'ref':ref,'state':state})
                result={'moves':moves,'exceptions':exceptions}
            elif self.path=='/review':
                if args['context'].get('place')!='private':raise ValueError('Private owner review required')
                offset=args.get('offset',0)
                if type(offset) is not int or offset<0:raise ValueError('Invalid offset')
                rows=self.server.recall.select(args['context'],explicit=True,review=True)['matches']
                skipped=set(args.get('skip_docs',[]))
                if skipped:
                    rows=[row for row in rows if row['ref'].partition('#')[0] not in skipped]
                result={'candidates':rows[offset:offset+24],'total':len(rows),'next_offset':offset+24 if offset+24<len(rows) else None,'coverage':'PPIS-created records in active scope; critical, archived and emotional state excluded'}
            elif self.path=='/dream/feed':
                result=self.server.dreams.feed(args.get('run_id'),args.get('offset',0),args.get('ref'))
            elif self.path=='/dream/progress':
                result=self.server.dreams.progress()
            elif self.path=='/dream/start':
                result=self.server.dreams.start(args['session_id'],include_life=args.get('include_life') is True)
            elif self.path=='/dream/batch':
                result=self.server.dreams.batch(args['run_id'],args['session_id'],args.get('offset',0),args.get('ids'),args.get('source','choices'))
            elif self.path=='/dream/search':
                result=self.server.dreams.search(args['run_id'],args['session_id'],args['query'])
            elif self.path=='/dream/write':
                missing=[key for key in ('run_id','session_id','kind','body') if key not in args]
                if missing:return self.reply(400,{'error':'Missing dream write field: '+', '.join(missing)})
                try:
                    result=self.server.dreams.write(args['run_id'],args['session_id'],args['kind'],args.get('confidence'),args.get('evidence'),args['body'],args.get('heading'),args.get('ref'),args.get('revision'))
                except ValueError as error:
                    return self.reply(400,{'error':str(error)})
            elif self.path=='/dream/finish':
                result=self.server.dreams.finish(args['run_id'],args['session_id'],args.get('summary',''))
            elif self.path=='/dream/snapshot':
                result=self.server.dreams.snapshot()
            elif self.path=='/dream/commit':
                result=self.server.dreams.commit(args['run_id'],args['slug'],args['intent'],args['body'],args['expected_revision'])
            elif self.path=='/dream/undo':
                result=self.server.dreams.undo(args['run_id'])
            elif self.path=='/dream/put-back':
                result=self.server.dreams.put_back(args['run_id'])
            elif self.path=='/scope-preview':
                result=self.server.changes.preview_scope(args['slug'],args['sid'],args['revision'],args['scope'])
            elif self.path=='/preview':
                result=self.server.changes.preview(args['slug'],args['intent'],args.get('body'),expected_revision=args.get('expected_revision'))
            elif self.path=='/commit-approved':
                saved=self.server.changes.commit_approved(args['token']);result={'saved':True,'revision':saved['_id']}
            elif self.path=='/discard':
                self.server.changes.discard(args['token']);result={'discarded':True}
            else:
                return self.reply(404, {'error':'Unknown operation'})
            self.reply(200,result)
        except (ValueError,KeyError,TypeError):
            self.reply(400,{'error':'Invalid request or expired preview'})
        except Exception:
            self.reply(503,{'error':'Memory operation unavailable; no success claimed'})

    def reply(self,status,value):
        body=json.dumps(value,ensure_ascii=False,default=str).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

if __name__=='__main__':
    TOKEN.parent.mkdir(parents=True,exist_ok=True)
    try:
        with TOKEN.open('x',encoding='utf-8') as output:output.write(secrets.token_urlsafe(48))
    except FileExistsError:pass
    token=TOKEN.read_text(encoding='utf-8').strip()
    if len(token)<32:raise ValueError('Invalid private service token')
    store=open_owner_store()
    server=MemoryServer(('127.0.0.1',3092),store,token,ROOT / '.private/ppis/learning-settings.json')
    print('PPIS Memory on 127.0.0.1:3092. Keep this console open.',flush=True)
    try:server.serve_forever()
    finally:server.server_close();store.close()



