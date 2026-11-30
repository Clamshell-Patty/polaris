"""Mk3 current sections in Asuna's existing private Mongo vector space."""
import time
import re
import httpx
from asuna.evidence import canonical, sha
from asuna.retrieval import Retrieval
from asuna.records import memories


class _NoBodyEvidence:
    def record(self, kind, payload):
        # Embedding request bodies are private memory, not diagnostic artifacts.
        return ''


class _PpisRetrieval(Retrieval):
    def _embed(self, texts, purpose):
        try:
            return super()._embed(texts, purpose)
        except httpx.HTTPStatusError as error:
            response=error.response
            # This llama-server build returns 500 for oversized document input.
            # Normalize only that refusal so Asuna reuses its existing excerpt retries.
            oversized=re.search(r'input \(\d+ tokens\) is too large to process.*physical batch size',response.text,re.IGNORECASE|re.DOTALL)
            if purpose!='document' or response.status_code!=500 or not oversized:
                raise
            refusal=httpx.Response(400,content=response.content,headers=response.headers,request=error.request)
            raise httpx.HTTPStatusError('Embedding document exceeds physical batch size',request=error.request,response=refusal) from error


class SemanticRecall:
    def __init__(self, store, owner):
        self.store, self.owner = store, owner
        self.retrieval = _PpisRetrieval(store, _NoBodyEvidence())
        self.retrieval.http.client.timeout = httpx.Timeout(5, connect=1)
        self.ready = False
        self.retry_at = 0

    def key(self, row):
        return 'ppis-section-' + sha(canonical([self.owner, row['ref'], row['revision'],
            row['text'], self.retrieval.revision]))

    def search(self, rows, query):
        if not query.strip() or not rows:
            return [], 'lexical; no semantic query or eligible sections'
        if time.monotonic() < self.retry_at:
            return [], 'lexical fallback; semantic retry pending'
        try:
            # Probe the query first: an unavailable embedder must not create pending rows.
            vector = self.retrieval.embed([query], 'query')[0]
            candidates = {self.key(row): row for row in rows}
            pending = 0
            indexed = 0
            pairs = []
            for key, row in candidates.items():
                saved = memories.get(self.store, key)
                if not saved or saved.get('embedding_status') not in ('READY', 'REFUSED'):
                    if indexed >= 8:
                        pending += 1
                        continue
                    if not saved:
                        saved = memories.save(self.store, {'_id': key, 'scope_key': key,
                            'character_id': self.owner, 'policy_epoch': 1, 'status': 'active',
                            'kind': 'ppis_document_section', 'body_markdown': row['text'],
                            'source': row['ref'], 'embedding_status': 'PENDING'}, stream='ppis-semantic')
                    self.retrieval._index_one(saved)
                    indexed += 1
                    saved = memories.get(self.store, key)
                if saved.get('embedding_status') == 'READY':
                    pairs.append((key, 1))
            if not self.ready:
                self.ready = self.retrieval.ensure_index(timeout=1)
            if not self.ready:
                return [], 'lexical fallback; native vector index not ready'
            hits = memories.nearest(self.store, vector, 12, pairs, character=self.owner,
                revision=self.retrieval.revision, kind='ppis_document_section')
            # Return current canonical sections only, never the derived copy's text.
            matches = [(candidates[key], score) for key, score in hits
                       if key in candidates]
            return matches, f'current-document lexical + native Mongo vector; {pending} eligible sections pending'
        except Exception:
            self.retry_at = time.monotonic() + 120
            return [], 'lexical fallback; semantic service unavailable'

    def close(self):
        self.retrieval.close()

