// class_app and class_log (kit phase 2, K5): the Python and the Node route tables answer the same requests the same way,
// and log lines are one JSON object with secrets hidden.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (text) => console.log(`  ok  ${text}`);
const python = spawnSync('python3', ['--version']).status === 0 ? 'python3' : 'python';

const work = mkdtempSync(join(tmpdir(), 'class-app-'));
try {
  for (const f of ['class_app.py', 'class_app.mjs', 'class_log.py', 'class_log.mjs', 'class_schema.py', 'class_schema.mjs', 'class_auth.py', 'class_auth.mjs']) cpSync(join(repo, 'student', f), join(work, f));
  mkdirSync(join(work, 'schemas'));
  writeFileSync(join(work, 'schemas', 'note.json'), JSON.stringify({ type: 'object', title: 'Note', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', title: 'Note', minLength: 1, maxLength: 20 } } }));

  // the same requests for both languages
  const ev = (method, path, body, extra = {}) => ({ rawPath: path, rawQueryString: extra.qs ?? '', requestContext: { http: { method }, requestId: 'req-12345678-abc' }, body: body ?? null, isBase64Encoded: false, headers: {} });
  const cases = [
    ['health', ev('GET', '/health')],
    ['head', ev('HEAD', '/health')],
    ['query', ev('GET', '/hello', null, { qs: 'name=Sam&name=Ann' })],
    ['param', ev('GET', '/notes/a%20b')],
    ['missing', ev('GET', '/notes/none')],
    ['tuple', ev('GET', '/teapot')],
    ['none', ev('DELETE', '/notes/1')],
    ['passthrough', ev('GET', '/raw')],
    ['created', ev('POST', '/notes', JSON.stringify({ text: 'hi' }))],
    ['invalid', ev('POST', '/notes', JSON.stringify({ text: '', extra: 1 }))],
    ['badjson', ev('POST', '/notes', '{nope')],
    ['array', ev('POST', '/notes', '[1]')],
    ['method', ev('PUT', '/notes')],
    ['unknown', ev('GET', '/nothing/here')],
    ['signin', ev('GET', '/me')],
    ['storage', ev('GET', '/storage')],
    ['crash', ev('GET', '/crash')],
  ];
  writeFileSync(join(work, 'cases.json'), JSON.stringify(cases));

  writeFileSync(join(work, 'run.py'), `
import json, sys
sys.path.insert(0, ${JSON.stringify(work)})
import class_app

class StorageError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind

app = class_app.App()

@app.get("/health")
def health(req): return {"ok": True}

@app.get("/hello")
def hello(req): return {"name": req.query.get("name")}

@app.get("/notes/{id}")
def one(req):
    if req.params["id"] == "none": raise class_app.HttpError(404, "No note with that id.")
    return {"id": req.params["id"]}

@app.get("/teapot")
def teapot(req): return (418, {"short": True})

@app.delete("/notes/{id}")
def gone(req): return None

@app.get("/raw")
def raw(req): return {"statusCode": 302, "headers": {"location": "/"}, "body": ""}

@app.post("/notes", schema="note", status=201)
def add(req): return class_app.reply(201, {"text": req.body["text"]}, {"x-extra": "1"})

@app.get("/notes")
def notes(req): return []

@app.get("/me", signed_in=True)
def me(req): return req.user

@app.get("/storage")
def storage(req): raise StorageError("not_enabled", "Class storage is not switched on.")

@app.get("/crash")
def crash(req): return 1 / 0

out = {}
for name, event in json.load(open(${JSON.stringify(join(work, 'cases.json'))})):
    out[name] = app.handle(event)
print("@@" + json.dumps(out))
`);
  writeFileSync(join(work, 'run.mjs'), `
import { readFileSync } from 'node:fs';
import { App, HttpError, reply } from ${JSON.stringify(pathToFileURL(join(work, 'class_app.mjs')).href)};
class StorageError extends Error { constructor(kind, message) { super(message); this.name = 'StorageError'; this.kind = kind; } }
const app = new App();
app.get('/health', () => ({ ok: true }));
app.get('/hello', (req) => ({ name: req.query.name }));
app.get('/notes/{id}', (req) => { if (req.params.id === 'none') throw new HttpError(404, 'No note with that id.'); return { id: req.params.id }; });
app.get('/teapot', () => reply(418, { short: true }));
app.delete('/notes/{id}', () => undefined);
app.get('/raw', () => ({ statusCode: 302, headers: { location: '/' }, body: '' }));
app.post('/notes', { schema: 'note', status: 201 }, (req) => reply(201, { text: req.body.text }, { 'x-extra': '1' }));
app.get('/notes', () => []);
app.get('/me', { signedIn: true }, (req) => req.user);
app.get('/storage', () => { throw new StorageError('not_enabled', 'Class storage is not switched on.'); });
app.get('/crash', () => { null.x; });
const out = {};
for (const [name, event] of JSON.parse(readFileSync(${JSON.stringify(join(work, 'cases.json'))}, 'utf8'))) out[name] = await app.handle(event);
console.log('@@' + JSON.stringify(out));
`);
  const run = (cmd, file) => {
    const r = spawnSync(cmd, [file], { cwd: work, encoding: 'utf8', env: { ...process.env, CLASS_AUTH: 'on', LOG_LEVEL: 'info' } });
    assert.equal(r.status, 0, r.stderr);
    const at = r.stdout.indexOf('@@');
    return { answers: JSON.parse(r.stdout.slice(at + 2).trim()), logs: r.stdout.slice(0, at).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  };
  const py = run(python, join(work, 'run.py'));
  const js = run(process.execPath, join(work, 'run.mjs'));

  const body = (a) => (a?.body ? JSON.parse(a.body) : null);
  for (const [lang, { answers: a }] of [['Python', py], ['Node', js]]) {
    const st = (n) => a[n]?.statusCode;
    assert.equal(st('health'), 200, lang);
    assert.deepEqual(body(a.health), { ok: true });
    assert.equal(a.health.headers['x-request-id'], 'req-12345678-abc', `${lang}: every answer names the request id`);
    assert.equal(st('head'), 200, `${lang}: HEAD is answered by the GET route`);
    assert.deepEqual(body(a.query), { name: 'Sam' }, `${lang}: query has the first value`);
    assert.deepEqual(body(a.param), { id: 'a b' }, `${lang}: {id} is decoded`);
    assert.deepEqual([st('missing'), body(a.missing)], [404, { error: 'not_found', message: 'No note with that id.' }], lang);
    assert.deepEqual([st('tuple'), body(a.tuple)], [418, { short: true }], lang);
    assert.equal(st('none'), 204, lang);
    assert.deepEqual([st('passthrough'), a.passthrough.headers.location], [302, '/'], `${lang}: a full answer passes through`);
    assert.deepEqual([st('created'), body(a.created), a.created.headers['x-extra']], [201, { text: 'hi' }, '1'], lang);
    assert.equal(st('invalid'), 400, lang);
    assert.equal(body(a.invalid).error, 'invalid');
    assert.deepEqual(Object.keys(body(a.invalid).fields).sort(), ['extra', 'text'], `${lang}: every field's problem`);
    assert.deepEqual([st('badjson'), body(a.badjson).error], [400, 'bad_json'], lang);
    assert.deepEqual([st('array'), body(a.array).error], [400, 'bad_json'], lang);
    assert.deepEqual([st('method'), body(a.method).error, a.method.headers.allow], [405, 'method_not_allowed', 'GET, POST'], lang);
    assert.equal(a.unknown, null, `${lang}: an address with no route is left to the older routes`);
    assert.deepEqual([st('signin'), body(a.signin).error], [401, 'sign_in_required'], lang);
    assert.deepEqual([st('storage'), body(a.storage)], [503, { error: 'not_enabled', message: 'Class storage is not switched on.' }], lang);
    assert.deepEqual([st('crash'), body(a.crash).error], [500, 'server_error'], lang);
    assert.match(body(a.crash).message, /report code req-1234/, `${lang}: a crash names a short code, never the exception text`);
    assert.ok(!/division|null|reading/i.test(a.crash.body), `${lang}: the visitor never sees the exception`);
  }
  for (const name of Object.keys(py.answers)) assert.deepEqual(body(py.answers[name]), body(js.answers[name]), `Python and Node give the same body for ${name}`);
  say('Python and Node route tables: params, query, HEAD, tuple/reply/204/pass-through, schema 400 with fields, bad JSON, 405 with Allow, 401, 503, 500 with a request code; identical bodies');

  for (const [lang, { logs }] of [['Python', py], ['Node', js]]) {
    const crash = logs.find((l) => l.msg === 'request failed');
    assert.ok(crash, `${lang}: the crash is logged`);
    assert.equal(crash.level, 'error');
    assert.equal(crash.request_id, 'req-12345678-abc');
    assert.equal(crash.path, '/crash');
    assert.ok(crash.where && crash.error_type, `${lang}: the log says where it failed: ${JSON.stringify(crash)}`);
  }
  say('a crash is one JSON log line with the request id, the error type and where it happened');

  // class_log on its own: one JSON line, secrets hidden, long values cut, LOG_LEVEL
  writeFileSync(join(work, 'log.py'), `
import sys; sys.path.insert(0, ${JSON.stringify(work)})
import class_log
class_log.info("hello", user_id="u1", password="hunter2", api_key="k", nested={"token": "t", "ok": 1}, long="x" * 400, msg="clash")
class_log.debug("hidden unless debug")
class_log.warn("careful", n=3)
`);
  writeFileSync(join(work, 'log.mjs'), `
import * as log from ${JSON.stringify(pathToFileURL(join(work, 'class_log.mjs')).href)};
log.info('hello', { user_id: 'u1', password: 'hunter2', api_key: 'k', nested: { token: 't', ok: 1 }, long: 'x'.repeat(400), msg: 'clash' });
log.debug('hidden unless debug');
log.warn('careful', { n: 3 });
`);
  for (const [cmd, file] of [[python, 'log.py'], [process.execPath, 'log.mjs']]) {
    for (const level of ['info', 'debug']) {
      const r = spawnSync(cmd, [join(work, file)], { encoding: 'utf8', env: { ...process.env, LOG_LEVEL: level } });
      assert.equal(r.status, 0, r.stderr);
      const lines = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(lines.length, level === 'debug' ? 3 : 2, `${file} at ${level}`);
      const first = lines[0];
      assert.equal(first.level, 'info');
      assert.equal(first.msg, 'hello');
      assert.equal(first.user_id, 'u1');
      assert.equal(first.password, '[hidden]');
      assert.equal(first.api_key, '[hidden]');
      assert.deepEqual(first.nested, { token: '[hidden]', ok: 1 });
      assert.equal(first.long.length, 303);
      assert.equal(first.field_msg, 'clash', 'a field cannot overwrite msg');
      assert.match(first.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      assert.ok(!r.stdout.includes('hunter2'));
    }
  }
  say('class_log: one JSON line per message in Python and Node, secrets hidden, values cut to 300 characters, debug only with LOG_LEVEL=debug');

  // a route with a schema that does not exist fails at start, not on the first visitor
  writeFileSync(join(work, 'bad.py'), [`import sys; sys.path.insert(0, ${JSON.stringify(work)})`, 'import class_app', 'app = class_app.App()', '@app.post("/x", schema="nope")', 'def x(req): return {}', ''].join('\n'));
  assert.match(spawnSync(python, [join(work, 'bad.py')], { encoding: 'utf8' }).stderr, /no backend\/schemas\/nope\.json|nope/i);
  writeFileSync(join(work, 'bad.mjs'), `import { App } from ${JSON.stringify(pathToFileURL(join(work, 'class_app.mjs')).href)};\nnew App().post('/x', { schema: 'nope' }, () => ({}));\n`);
  assert.match(spawnSync(process.execPath, [join(work, 'bad.mjs')], { encoding: 'utf8' }).stderr, /nope/);
  say('a route naming a missing schema fails when the backend starts');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('class_app: all checks passed');
