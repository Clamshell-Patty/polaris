"""Fixed QQ CDN image download, normalization without executing image content."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import json
from chat_router_media import download_image, image_data_url

try:
    args = json.loads(sys.stdin.buffer.read(10000))
    image = image_data_url(download_image(args['url']))
    print(json.dumps({'ok': True, 'data': image.split(',', 1)[1]}))
except Exception:
    print(json.dumps({'ok': False}))
