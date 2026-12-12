// Example tests for the backend: copy one when you add a route. Run them with  npm test  (or  npm test -- --backend).
//
// Each test calls handler(event) the way the platform does, so what passes here works the same once deployed. Saved data goes to a
// test folder (CLASS_STORAGE_DIR), never to the data npm run dev uses. These files are never uploaded with the backend.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const storage = mkdtempSync(join(tmpdir(), 'class-storage-test-'));
process.env.CLASS_STORAGE_DIR = storage;
const { handler } = await import('../index.mjs'); // after the folder is set
after(() => rmSync(storage, { recursive: true, force: true }));

/** One request, like the page's api(): returns [status, data]. */
async function call(method, path, body, query = '') {
  const answer = await handler({ rawPath: path, rawQueryString: query, headers: {}, isBase64Encoded: false,
    requestContext: { http: { method }, requestId: 'test-request' }, body: body === undefined ? null : JSON.stringify(body) });
  return [answer.statusCode, answer.body ? JSON.parse(answer.body) : null];
}

test('health answers', async () => {
  assert.deepEqual(await call('GET', '/health'), [200, { ok: true }]);
});

test('a note without text is refused with the field problem', async () => {
  const [status, data] = await call('POST', '/notes', { text: '' });
  assert.equal(status, 400);
  assert.equal(data.error, 'invalid');
  assert.ok(data.fields.text); // the page shows this next to the field
});

test('a saved note is listed', async () => {
  const [status, note] = await call('POST', '/notes', { text: 'Buy milk' });
  assert.equal(status, 201);
  const [, data] = await call('GET', '/notes');
  assert.deepEqual(data.notes.at(-1), note);
});

test('an unknown address is 404', async () => {
  assert.equal((await call('GET', '/no-such-route'))[0], 404);
});
