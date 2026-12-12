"""Example tests for the backend: copy one when you add a route. Run them with  npm test  (or  npm test -- --backend).

Each test calls app.handler(event, None) the way the platform does, so what passes here works the same once deployed. Saved data goes to a
test folder (CLASS_STORAGE_DIR), never to the data npm run dev uses. These files are never uploaded with the backend.
"""
import json
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the backend folder, so `import app` works
STORAGE = tempfile.mkdtemp(prefix="class-storage-test-")
os.environ["CLASS_STORAGE_DIR"] = STORAGE

import app  # noqa: E402  (after the folder is on the path)


def call(method, path, body=None, query=""):
    """One request, like the page's api(): returns (status, data)."""
    event = {"rawPath": path, "rawQueryString": query, "headers": {}, "isBase64Encoded": False,
             "requestContext": {"http": {"method": method}, "requestId": "test-request"},
             "body": None if body is None else json.dumps(body)}
    answer = app.handler(event, None)
    return answer["statusCode"], (json.loads(answer["body"]) if answer.get("body") else None)


def tearDownModule():
    shutil.rmtree(STORAGE, ignore_errors=True)


class StarterRoutes(unittest.TestCase):
    def test_health_answers(self):
        self.assertEqual(call("GET", "/health"), (200, {"ok": True}))

    def test_a_note_without_text_is_refused_with_the_field_problem(self):
        status, data = call("POST", "/notes", {"text": ""})
        self.assertEqual(status, 400)
        self.assertEqual(data["error"], "invalid")
        self.assertIn("text", data["fields"])  # the page shows this next to the field

    def test_a_saved_note_is_listed(self):
        status, note = call("POST", "/notes", {"text": "Buy milk"})
        self.assertEqual(status, 201)
        status, data = call("GET", "/notes")
        self.assertEqual(status, 200)
        self.assertIn(note, data["notes"])

    def test_an_unknown_address_is_404(self):
        self.assertEqual(call("GET", "/no-such-route")[0], 404)


if __name__ == "__main__":
    unittest.main()
