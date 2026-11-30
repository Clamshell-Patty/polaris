"""Revisioned, bounded writes for the QQ public-memory route."""
from contextlib import closing
from hashlib import sha256
from pathlib import Path
import re
import sqlite3
import time
import uuid

from changes import DocumentChanges
from recall import public_memory_enabled
from connectors.qq.chat_router_review import obvious_private


class PublicWrites:
    def __init__(self, store, owner, rate_path, enabled=public_memory_enabled, now=time.time):
        self.changes=DocumentChanges(store,owner,author='qq:public')
        self.reader=self.changes.reader
        self.rate_path=Path(rate_path)
        self.enabled=enabled
        self.now=now

    def reserve(self, chat):
        key=sha256(chat.encode('utf-8')).hexdigest();now=self.now()
        with closing(sqlite3.connect(self.rate_path,timeout=3)) as db:
            db.execute('CREATE TABLE IF NOT EXISTS writes(chat TEXT NOT NULL, at REAL NOT NULL)')
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM writes WHERE at <= ?', (now-3600,))
            if db.execute('SELECT COUNT(*) FROM writes WHERE chat=?',(key,)).fetchone()[0]>=20:
                raise ValueError('Public memory write limit reached for this chat')
            db.execute('INSERT INTO writes(chat,at) VALUES (?,?)',(key,now))
            db.commit()

    def write(self, request):
        if not self.enabled():raise ValueError('Public memory is off')
        if not isinstance(request,dict) or set(request)-{'action','chat','text','ref','revision'}:
            raise ValueError('Invalid public memory arguments')
        action=request.get('action');chat=request.get('chat')
        match=re.fullmatch(r'qq:(group|private):[1-9][0-9]{0,19}',chat) if isinstance(chat,str) else None
        if action not in ('remember','revise','forget') or not match:raise ValueError('Invalid public memory request')
        text=request.get('text')
        if action!='forget':
            if not isinstance(text,str) or not text.strip() or len(text)>300:raise ValueError('Public memory must contain 1 to 300 characters')
            if obvious_private(text):raise ValueError('Public memory may not contain private details')
        elif text is not None:raise ValueError('Forget does not accept text')
        if action=='remember':
            if request.get('ref') is not None or request.get('revision') is not None:raise ValueError('Remember does not accept a reference')
            slug='ppis-'+str(uuid.uuid4())
            tags=['ppis.scope:public','ppis.source:qq-'+match.group(1),'ppis.qq_chat:'+chat]
            intent={'op':'append_section','heading':'Public chat memory','reason':'Public chat memory','visibility':'owner_private','inject':'on_demand','tags':tags}
            preview=self.changes.preview(slug,intent,text)
            sid=preview['after']['sections'][-1]['sid']
        else:
            ref=request.get('ref');revision=request.get('revision')
            if not isinstance(ref,str) or len(ref)>512 or not re.fullmatch(r'[^#\s]+#[^#\s]+',ref) or not isinstance(revision,str) or not revision:
                raise ValueError('A public memory reference and revision are required')
            slug,sid=ref.split('#',1)
            current,doc=self.reader.read(slug)
            section=next((s for s in (doc or {}).get('sections',[]) if s.get('sid')==sid),None)
            tags=section.get('tags',[]) if section else []
            if not section or [t for t in tags if t.startswith('ppis.scope:')]!=['ppis.scope:public'] or 'ppis.archived' in tags or 'ppis.critical' in tags:
                raise ValueError('Only active public memory can be changed')
            if current!=revision:raise ValueError('Memory changed; read it again')
            if action=='revise':intent={'op':'replace_section','sid':sid,'body_sha256':section['body_sha256'],'reason':'Public chat revision'}
            else:intent={'op':'set_tags','sid':sid,'tags':tags+['ppis.archived'],'inject':'never','reason':'Public chat forget'}
            preview=self.changes.preview(slug,intent,text,expected_revision=revision)
        try:
            if not self.enabled():raise ValueError('Public memory is off')
            self.reserve(chat)
            if not self.enabled():raise ValueError('Public memory is off')
            result=self.changes.commit_approved(preview['token'])
            return {'saved':True,'action':action,'ref':slug+'#'+sid,'revision':result['_id']}
        finally:
            self.changes.discard(preview['token'])
