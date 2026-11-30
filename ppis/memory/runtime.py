"""Connect to the existing owner database; never initialize or migrate it."""
import json
from pathlib import Path
from urllib.parse import quote
from asuna.state import Store

CREDENTIALS = Path(__file__).resolve().parents[2] / '.private/ppis/credentials.json'

def open_owner_store():
    credentials = json.loads(CREDENTIALS.read_text(encoding='utf-8-sig'))
    mapping_path = Path(__file__).resolve().parents[2] / '.private/ppis/legacy-conversations.json'
    mappings = json.loads(mapping_path.read_text(encoding='utf-8')) if mapping_path.exists() else {}
    if not isinstance(mappings, dict) or any(
        not isinstance(value, str) or key != 'sessions/'+value+'/memory.md'
        or not value.startswith('session-') for key, value in mappings.items()):
        raise ValueError('Invalid verified legacy conversation mapping')
    store = Store({'database': 'polaris_owner', 'allowed_databases': ['polaris_owner'],
        'database_timeout_ms': 5000, 'legacy_conversations': mappings,
        'embedding': {'base_url':'http://127.0.0.1:18081/v1', 'model':'nomic-embed-text-v2-moe',
            'dimensions':768, 'query_prefix':'search_query: ', 'document_prefix':'search_document: '},
        'mongo_uri': 'mongodb://qualification:' + quote(credentials['password'], safe='')
            + '@127.0.0.1:37691/?authSource=admin&directConnection=true'})
    store.ping()
    return store

if __name__ == '__main__':
    store = open_owner_store()
    try:
        print(json.dumps({'database': store.name, 'reachable': True,
            'document_heads': store.collection('state_heads').count({}),
            'memory_records': store.collection('memory_units').count({})}))
    finally:
        store.close()
