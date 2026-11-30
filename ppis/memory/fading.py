"""Dates of committed deliveries and explicit reads, private to the Memory service."""
from contextlib import contextmanager, closing
from datetime import date, timedelta
from pathlib import Path
import sqlite3

FADED = 'ppis.faded:'


class UsageDates:
    def __init__(self, path, since, today=date.today):
        self.path = Path(path)
        self.since = since
        self.today = today
        with self.connection() as db:
            db.execute("CREATE TABLE IF NOT EXISTS usage(ref TEXT PRIMARY KEY, shown TEXT, last_read TEXT, prior_read TEXT)")

    @contextmanager
    def connection(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            yield db

    def note(self, refs, read=False):
        refs = {ref for ref in refs if isinstance(ref, str) and ref.startswith('ppis-') and '#' in ref and len(ref)<=512}
        if not refs:
            return
        day = self.today().isoformat()
        sql = ("INSERT INTO usage(ref,last_read) VALUES (?,?) ON CONFLICT(ref) DO UPDATE SET prior_read=last_read,last_read=excluded.last_read"
               if read else
               "INSERT INTO usage(ref,shown) VALUES (?,?) ON CONFLICT(ref) DO UPDATE SET shown=excluded.shown WHERE shown IS NOT excluded.shown")
        with self.connection() as db:
            db.executemany(sql, [(ref, day) for ref in refs])

    def moves(self, reader):
        from asuna import memory_tiers
        today = self.today()
        cutoff = (today-timedelta(days=60)).isoformat()
        with self.connection() as db:
            usage = {ref:(shown, last, prior) for ref, shown, last, prior in db.execute('SELECT * FROM usage')}
        overridden = {(row['doc'],row['sid']) for row in memory_tiers.items(reader.store,reader.owner).rows()}
        for slug in reader.list():
            if not slug.startswith('ppis-'):
                continue
            revision, doc = reader.read(slug)
            if not doc or doc.get('kind')!='working':
                continue
            sections = doc.get('sections', [])
            superseded = {s.get('corrects') for s in sections}
            changes = []
            for section in sections:
                sid = section['sid']
                tags = section.get('tags', [])
                if (sid in superseded or (slug,sid) in overridden or section.get('visibility')!='owner_private'
                    or any(t.startswith('ppis.interlocutor:') and t!='ppis.interlocutor:owner' for t in tags)
                    or 'ppis.scope:owner' not in tags or any(t in tags for t in ('ppis.archived','ppis.critical','ppis.kind:mood','ppis.kind:diary'))
                    or any(t.startswith(('ppis.state:', 'ppis.source:qq', 'ppis.qq_')) for t in tags)):
                    continue
                shown, last, prior = usage.get(slug+'#'+sid,(None,None,None))
                tier = section.get('inject','on_demand')
                faded = next((t[len(FADED):] for t in tags if t.startswith(FADED)),None)
                if tier=='on_demand' and not faded and max(shown or '',last or '',self.since.isoformat())<=cutoff:
                    target='never'
                elif tier=='never' and faded and prior and prior>=max(faded,self.since.isoformat(),(today-timedelta(days=30)).isoformat()):
                    target='on_demand'
                else:
                    continue
                changes.append((section,target))
            if not changes:
                continue
            # Only sections already present before the cutoff may fade. Inspector
            # commits use author owner; compare sections so a sibling edit is scoped.
            old = set()
            protected = set()
            offset = 0
            while offset is not None:
                page = reader.history(slug,offset)
                for item in page['revisions']:
                    stamp = date.fromisoformat(str(item['created_at'])[:10]).isoformat()
                    if stamp>=cutoff and item.get('author')!='owner':
                        continue
                    current = reader.read_revision(slug,item['_id'])['content']
                    rows = {s['sid']:s for s in current.get('sections',[])}
                    if stamp<cutoff:
                        old.update(rows)
                    if item.get('author')=='owner':
                        parent = item.get('parent_revision_id')
                        before = reader.read_revision(slug,parent)['content'] if parent else {}
                        previous = {s['sid']:s for s in before.get('sections',[])}
                        protected.update(sid for sid,s in rows.items() if previous.get(sid)!=s)
                offset = page['next_offset']
            for section,target in changes:
                sid=section['sid']
                if sid not in protected and (target=='on_demand' or sid in old):
                    yield slug,revision,section,target
