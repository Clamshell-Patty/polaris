"""Exact native document previews. Authenticated owner UI or standing-authorized model writes may commit.

Pending previews live in this process; restart invalidates them. Not a public API.
"""
from copy import deepcopy
from secrets import token_urlsafe
from threading import RLock
from asuna.documents import DocumentStore
from native_documents import NativeDocuments


class _PreviewReady(Exception):
    pass


class DocumentChanges:
    def __init__(self, store, owner, author='owner'):
        self.author = author
        self.docs = DocumentStore(store, owner)
        self.reader = NativeDocuments(store, owner)
        self.pending = {}
        self.lock = RLock()

    def preview(self, slug, intent, body=None, *, expected_revision=None):
        with self.lock:
            if self.docs.is_journal(slug) or intent.get('kind') == 'journal':
                raise ValueError('Journal changes require an explicit migration-aware operation')
            if len(self.pending) >= 100:
                raise ValueError('Review or discard pending previews first')
            revision, before = self.reader.read(slug)
            if expected_revision is not None and revision != expected_revision:
                raise ValueError("Memory changed since it was read; read the current revision before editing")
            intent, body = deepcopy(intent), deepcopy(body)
            token = token_urlsafe(32)
            captured = {}
            def capture(_slug, content, _intent):
                captured['after'] = deepcopy(content)
                raise _PreviewReady()
            try:
                self.docs.apply(slug, intent, body, base_revision_id=revision,
                    author=self.author, mutation_id=token, budget=capture)
            except _PreviewReady:
                pass
            if 'after' not in captured:
                raise RuntimeError('Native preview did not reach validation')
            self.pending[token] = (slug, intent, body, revision)
            return {'token': token, 'slug': slug, 'base_revision': revision,
                    'before': before, 'after': captured['after']}

    def preview_scope(self, slug, sid, revision, scope):
        if not revision or not isinstance(scope, str) or not (
            scope in ('owner', 'public') or scope.startswith(('project:', 'conversation:')) and scope.split(':', 1)[1]
        ):
            raise ValueError('A destination scope and current revision are required')
        current, content = self.reader.read(slug)
        if revision != current:
            raise ValueError('Memory changed since the scope was reviewed')
        section = next((s for s in (content or {}).get('sections', []) if s['sid'] == sid), None)
        if section is None:
            raise ValueError('Section not found')
        old = section.get('tags', [])
        was_public = 'ppis.scope:public' in old
        if was_public == (scope == 'public'):
            raise ValueError('Choose a change into or out of public memory')
        if 'ppis.archived' in old:
            raise ValueError('Restore the archived section before changing its scope')
        # Do not carry private session IDs, applicability tags or learned roles into QQ.
        sources = [t for t in old if t in ('ppis.source:qq-group', 'ppis.source:qq-private', 'ppis.source:dsh')]
        source = sources[0] if len(sources) == 1 else 'ppis.source:dsh'
        tags = ['ppis.scope:' + scope, source]
        if scope != 'public':
            tags.append('ppis.interlocutor:owner')
        intent = {'op': 'set_tags', 'sid': sid, 'tags': tags, 'inject': 'on_demand',
                  'reason': 'Owner changed public memory scope'}
        return self.preview(slug, intent, expected_revision=revision)

    def discard(self, token):
        with self.lock:
            self.pending.pop(token, None)

    def commit_approved(self, token):
        with self.lock:
            slug, intent, body, revision = self.pending.pop(token)
            return self.docs.apply(slug, intent, body, base_revision_id=revision,
                author=self.author, mutation_id=token)

