"""Read-only access to owner-approved imported notes; never indexes or mutates them."""
import json
import math
from pathlib import Path
from asuna.records import memories
from asuna.retrieval import terms
from recall import applicable
from semantic import SemanticRecall

PREFIX = 'imported-notebook#'


def _json(path):
    try:
        value = path.read_text(encoding='utf-8-sig')
        return json.loads(value)
    except (OSError, ValueError):
        return None


class Notebook:
    def __init__(self, store, private_root):
        self.store = store
        root = Path(private_root)
        settings = _json(root / 'notebook-settings.json')
        self.enabled = isinstance(settings, dict) and settings.get('enabled') is True
        mapping = _json(root / 'notebook-scopes.json') if self.enabled else None
        self.scopes = mapping if isinstance(mapping, dict) else {}
        # A malformed table grants nothing. A missing table is intentionally empty.
        if any(not isinstance(k, str) or not k or not isinstance(v, str) or
               not (v == 'owner' or any(v.startswith(p) and v[len(p):].strip()
                    for p in ('project:', 'conversation:'))) for k, v in self.scopes.items()):
            self.scopes = {}

    def allowed(self, context):
        return (context.get('place') != 'public' and self.enabled and context.get('destination') == 'local' and
                context.get('interlocutor') == 'owner' and
                context.get('recall_interlocutor', 'owner') == 'owner' and
                context.get('source_platform') != 'qq' and
                not any(context.get(k) for k in ('qq_chat', 'qq_sender', 'qq_kind', 'qq_owner')) and
                not str(context.get('conversation', '')).startswith(('qq:', 'onebot-')))

    def eligible(self, row, context):
        scope = self.scopes.get(row.get('scope_key'))
        return (row.get('kind') == 'imported_entry' and row.get('status') == 'active' and
                scope is not None and applicable(scope, [], context))

    @staticmethod
    def record(row, preview=False):
        source = row.get('source_window')
        source = source if isinstance(source, dict) else {}
        def recorded(*values):
            return next((v for v in values if isinstance(v, str) and v.strip()), 'not recorded')
        text = row.get('body_markdown') or ''
        imported_on = source.get('imported_on') or (row.get('formed_at') or '')[:10]
        date_suffix = f' from {imported_on}' if imported_on else ''
        label = f'Imported notebook entry{date_suffix}; original wording, not confirmed current.'
        meta = {'label': label, 'name': recorded(row.get('title'), row.get('name'), source.get('title')),
                'source': recorded(row.get('source_identity'), row.get('source')),
                'origin': recorded(row.get('origin')),
                'speaker': recorded(row.get('speaker'), row.get('author'), source.get('speaker'), source.get('author'))}
        return {'ref': PREFIX + row['_id'], 'revision': row.get('revision'),
                ('preview' if preview else 'text'): text[:120] if preview else text,
                'source_platform': 'imported-notebook', 'interlocutor': meta['speaker'], 'notebook': meta}

    def fetch(self, context, ref):
        if not self.allowed(context) or not isinstance(ref, str) or not ref.startswith(PREFIX):
            return None
        key = ref[len(PREFIX):]
        if not key or '#' in key:
            return None
        row = memories.get(self.store, key, kind='imported_entry', status='active')
        return self.record(row) if row and self.eligible(row, context) else None

    def search(self, context, query):
        if not self.allowed(context) or not self.scopes or not isinstance(query, str) or not query.strip():
            return []
        rows = [r for r in memories.of_kind(self.store, 'imported_entry', scopes=list(self.scopes),
                status='active').rows() if self.eligible(r, context)]
        scores = {r['_id']: len(terms(query) & terms((r.get('body_markdown') or '') + ' ' +
                  self.record(r, preview=True)['notebook']['name'])) for r in rows}
        semantic_scores = {}
        if rows and self.store.config.get('embedding'):
            semantic = None
            try:
                semantic = SemanticRecall(self.store, '')
                retrieval = semantic.retrieval
                compatible = [r for r in rows if r.get('embedding_revision') == retrieval.revision and
                              r.get('embedding_status') == 'READY' and isinstance(r.get('embedding'), list) and
                              len(r['embedding']) == retrieval.dim and
                              all(isinstance(x, (int, float)) and math.isfinite(x) for x in r['embedding']) and
                              any(r['embedding'])]
                if compatible:
                    vector = retrieval.embed([query], 'query')[0]
                    ids = {r['_id'] for r in compatible}
                    for character in {r.get('character_id') for r in compatible if isinstance(r.get('character_id'), str)}:
                        pairs = list({(r['scope_key'], r['policy_epoch']) for r in compatible
                                      if r.get('character_id') == character})
                        for key, score in memories.nearest(self.store, vector, 6, pairs, character=character,
                                revision=retrieval.revision, kind='imported_entry'):
                            if key in ids:
                                semantic_scores[key] = score
            except Exception:
                pass  # Existing vectors/query service unavailable: retain word matching; never index.
            finally:
                if semantic is not None:
                    semantic.close()
        # Match Mk3's existing automatic admission floors; normal explicit results are untouched.
        found = [r for r in rows if scores[r['_id']] >= 2 or semantic_scores.get(r['_id'], 0) >= 0.45]
        found.sort(key=lambda r: (-scores[r['_id']], -semantic_scores.get(r['_id'], 0), r['_id']))
        return [self.record(r, preview=True) for r in found[:6]]
