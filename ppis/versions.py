"""Display metadata must not prevent a PPIS service from starting."""
import json
import logging
from pathlib import Path

def read_version(component):
    try:
        labels=json.loads((Path(__file__).resolve().parents[1]/'VERSION.json').read_text(encoding='utf-8'))
        label=labels[component]
        if not isinstance(label,str) or not label.strip():
            raise ValueError('Invalid label')
        return label
    except (OSError,UnicodeError,ValueError,KeyError,TypeError):
        logging.warning('Polaris VERSION.json label unavailable for %s; using unknown.',component)
        return 'unknown'
