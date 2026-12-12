// class_schema (kit phase 2, K3): the page (src/platform/schema.ts), the Python backend (class_schema.py) and the Node backend (class_schema.mjs) give
// the SAME answer and the SAME words for every case in tests/fixtures/schema_cases.json, refuse unsupported schema words, and load backend/schemas/<name>.json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'schema_cases.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'schema-'));

try {
  // the page's copy is TypeScript: Node 22 runs it after stripping the types (copied to .mts so no tsconfig is needed)
  copyFileSync(join(repo, 'starter', 'template', 'frontend', 'src', 'platform', 'schema.ts'), join(work, 'schema.mts'));
  const page = await import(pathToFileURL(join(work, 'schema.mts')).href);
  const node = await import(pathToFileURL(join(repo, 'student', 'class_schema.mjs')).href);
  const py = spawnSync(python, ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(repo, 'student'))})
import class_schema
f = json.load(open(${JSON.stringify(join(here, 'fixtures', 'schema_cases.json'))}, encoding='utf-8'))
out = {"cases": [class_schema.validate(f["schema"], c[1]) for c in f["cases"]], "bad": []}
for s in f["bad_schemas"]:
    try:
        class_schema.validate(s, {})
        out["bad"].append(None)
    except class_schema.SchemaError as e:
        out["bad"].append(str(e))
print(json.dumps(out))
`], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const pyOut = JSON.parse(py.stdout);
  fixture.cases.forEach(([name, value, expected], i) => {
    assert.deepEqual(page.validate(fixture.schema, value), expected, `page: ${name}`);
    assert.deepEqual(node.validate(fixture.schema, value), expected, `node: ${name}`);
    assert.deepEqual(pyOut.cases[i], expected, `python: ${name}`);
  });
  say(`${fixture.cases.length} cases: the page, Python and Node give the same problems in the same words`);

  fixture.bad_schemas.forEach((schema, i) => {
    assert.throws(() => page.validate(schema, {}), /not supported|may only be false/);
    assert.throws(() => node.validate(schema, {}), node.SchemaError);
    assert.ok(pyOut.bad[i], `python refuses bad schema ${i}`);
  });
  say('a schema with an unsupported word (or additionalProperties: true) is refused loudly by all three');

  // fromForm: text from a form becomes the schema's types
  const fd = page.fromForm(fixture.schema, { title: 'Hi', stars: '4', price: '', done: 'on' });
  assert.deepEqual(fd, { title: 'Hi', stars: 4, done: true });
  assert.deepEqual(page.fromForm(fixture.schema, { title: 'Hi' }).done, false, 'an unticked checkbox is false');
  say('fromForm turns form text into numbers and true/false; an empty number field is left out');

  // load by name from backend/schemas/
  const backend = join(work, 'backend');
  mkdirSync(join(backend, 'schemas'), { recursive: true });
  copyFileSync(join(repo, 'student', 'class_schema.py'), join(backend, 'class_schema.py'));
  copyFileSync(join(repo, 'student', 'class_schema.mjs'), join(backend, 'class_schema.mjs'));
  writeFileSync(join(backend, 'schemas', 'note.json'), JSON.stringify(fixture.schema));
  const nodeLocal = await import(pathToFileURL(join(backend, 'class_schema.mjs')).href);
  assert.deepEqual(nodeLocal.validate('note', {}), { title: 'Title is required.' });
  assert.throws(() => nodeLocal.validate('nothing', {}), /There is no backend\/schemas\/nothing\.json/);
  assert.throws(() => nodeLocal.validate('../x', {}), /lowercase letters/);
  const r = JSON.parse(nodeLocal.problemResponse({ title: 'Title is required.' }).body);
  assert.deepEqual(r, { error: 'invalid', message: 'Title is required.', fields: { title: 'Title is required.' } });
  const pyLoad = spawnSync(python, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(backend)}); import class_schema as s; print(json.dumps([s.validate("note", {}), json.loads(s.problem_response({"title": "x"})["body"])]))`], { encoding: 'utf8' });
  assert.equal(pyLoad.status, 0, pyLoad.stderr);
  assert.deepEqual(JSON.parse(pyLoad.stdout), [{ title: 'Title is required.' }, { error: 'invalid', message: 'x', fields: { title: 'x' } }]);
  say('validate("note", ...) reads backend/schemas/note.json; a missing or unsafe name is refused; a 400 answer carries every field problem');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('class_schema: all checks passed');
