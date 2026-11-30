"""Owner-local document reads using installed Asuna APIs, with no read-time migration.

Internal storage boundary only. Callers must apply audience/scope/export policy before
serving these records to a browser or model. This module opens no connection itself.
"""
from copy import deepcopy
from asuna import documents
from asuna.records import heads


class NativeDocuments:
    def __init__(self, store, owner):
        if not isinstance(owner, str) or not owner.strip():
            raise ValueError('An explicit existing owner corpus is required')
        self.store = store
        self.owner = owner
        self.docs = documents.DocumentStore(store, owner)

    def list(self):
        return self.docs.slugs()

    def history(self, slug, offset=0):
        if not isinstance(slug, str) or not slug or type(offset) is not int or offset < 0:
            raise ValueError('Document name and nonnegative offset required')
        if self.docs.is_journal(slug):
            return {'revisions': [], 'next_offset': None, 'note': 'Journal revision history is not supported in Inspector yet.'}
        rows = heads.history(self.store, self.docs.key(slug), by=('created_at', '_id')).rows(
            newest_first=True, skip=offset, limit=21,
            fields=['_id', 'created_at', 'author', 'reason', 'parent_revision_id'])
        return {'revisions': rows[:20], 'next_offset': offset+20 if len(rows)>20 else None}

    def read_revision(self, slug, revision):
        if not isinstance(slug, str) or not slug:
            raise ValueError('Document name required')
        row = heads.revision(self.store, revision, entity=self.docs.key(slug))
        if not row:
            raise ValueError('Revision not found in this document')
        return {key: deepcopy(row.get(key)) for key in
            ('_id', 'created_at', 'author', 'reason', 'parent_revision_id', 'content')}

    def read(self, slug):
        if not isinstance(slug, str) or not slug:
            raise ValueError('Document name is required')
        # DocumentStore.read calls _journal_import even for inspection. Keep native
        # row/head reads here; migration belongs to an explicitly approved operation.
        if self.docs.is_journal(slug):
            rows = documents.entries(self.store, self.owner, slug).rows()
            if rows:
                legacy = heads.current(self.store, self.docs.entity(slug), documents.SCOPE)
                if legacy:
                    raise RuntimeError('Journal migration state requires explicit reconciliation')
                latest = documents.last_revision(self.store, self.owner, slug, ['_id'])
                if not latest:
                    raise RuntimeError('Journal revision is unavailable')
                return latest['_id'], {'kind': 'journal', 'title': slug,
                    'source': {'origin': 'asuna'},
                    'sections': [{k: deepcopy(row[k]) for k in documents.SECTION_KEYS if k in row}
                                 for row in rows]}
            pair = heads.current(self.store, self.docs.entity(slug), documents.SCOPE)
            if pair is None:
                return None, None
            if not pair[1]:
                raise RuntimeError('Document revision is unavailable')
            return pair[0]['revision_id'], deepcopy(pair[1]['content'])
        revision, content = self.docs.read(slug)
        return revision, deepcopy(content)
