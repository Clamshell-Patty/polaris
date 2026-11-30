"""Exercise the Assembly HTTP handler without accessing real memory."""
import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError, URLError

import server


class FailureDetails(unittest.TestCase):
    def test_recall_failure_is_safe_and_attributed(self):
        for error, reason in [(URLError(TimeoutError()), 'timeout'),
                              (HTTPError('http://example.invalid', 503, 'sensitive', {}, None), 'HTTP 503')]:
            with self.subTest(reason=reason):
                body = json.dumps({'context': {'destination': 'local', 'place': 'public'},
                                   'query': 'fixture text'}).encode()
                handler = object.__new__(server.Handler)
                handler.headers = {'Host': '127.0.0.1:3093', 'Authorization': 'Bearer fixture',
                                  'Content-Length': str(len(body))}
                handler.path = '/assemble'
                handler.server = SimpleNamespace(token='fixture')
                handler.rfile = io.BytesIO(body)
                replies = []
                handler.reply = lambda status, value: replies.append((status, value))
                with patch.object(server.HTTP, 'open', side_effect=error):
                    handler.do_POST()
                status, value = replies[0]
                self.assertEqual(status, 503)
                self.assertRegex(value['error'], rf'\(memory recall, {reason}, \d+ ms\)$')
                self.assertNotIn('fixture', value['error'])
                self.assertNotIn('sensitive', value['error'])


if __name__ == '__main__':
    unittest.main()
