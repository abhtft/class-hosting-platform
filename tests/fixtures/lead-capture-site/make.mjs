// Makes site A of docs/learning/testing/LEAD_CAPTURE_TESTING.md with your own numbers, which are never written into the repository:
//
//   node tests/fixtures/lead-capture-site/make.mjs --phone <your number> --made-by <another number> --email <your e-mail> --out <a new folder>
//
// Numbers with the country code, digits only. It writes <out>/site (the website) and <out>/backend (its small backend): zip the CONTENTS of each and
// upload both on the project's Publish page.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(`--${name}`); return at < 0 ? '' : args[at + 1] ?? ''; };
const [phone, madeBy, email, out] = ['phone', 'made-by', 'email', 'out'].map(value);
if (![phone, madeBy].every((n) => /^\d{10,15}$/.test(n)) || phone === madeBy || !/^[^\s@"<>]+@[^\s@"<>]+$/.test(email) || !out || existsSync(out)) {
  console.error('Usage: node tests/fixtures/lead-capture-site/make.mjs --phone <digits with country code> --made-by <another number> --email <address> --out <a new folder>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
cpSync(join(here, 'site'), join(out, 'site'), { recursive: true });
cpSync(join(here, 'backend', 'app.py'), join(out, 'backend', 'app.py'));
for (const helper of ['class_leads.py', 'class_storage.py', 'class_log.py']) cpSync(join(here, '..', '..', '..', 'student', helper), join(out, 'backend', helper));
const page = join(out, 'site', 'index.html');
writeFileSync(page, readFileSync(page, 'utf8').replaceAll('__PHONE__', phone).replaceAll('__MADE_BY__', madeBy).replaceAll('__EMAIL__', email));
console.log(`Written: ${join(out, 'site')} and ${join(out, 'backend')}. Zip the contents of each and upload both.`);
