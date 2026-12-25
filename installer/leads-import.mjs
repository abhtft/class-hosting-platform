// Reads the file of `node admin.mjs leads-import` and counts what the leads function answers (lambda/lead_intake.py). Pure functions: no AWS here,
// and nothing about a person is ever printed (tests/test_leads_import.mjs). Guide: docs/LEADS.md, "Import old enquiries".

export const STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost', 'spam'];
const CHUNK = 50;
// The column names a file may use, in lower case. The first one that is there and not empty wins.
const NAMES = {
  name: ['name', 'full name', 'full_name', 'student name', 'student_name'],
  phone: ['phone', 'mobile', 'phone number', 'phone_number', 'mobile number', 'mobile_number', 'whatsapp'],
  email: ['email', 'e-mail', 'email address', 'email_address'],
  interest: ['interest', 'course', 'interested in', 'interested_in'],
  note: ['note', 'message', 'comment', 'comments'],
  page: ['page'],
  date: ['date', 'created', 'created_at', 'createdat', 'submitted', 'submitted_at', 'submittedat', 'timestamp', 'time'],
  status: ['status'],
};

/** The rows of a CSV text, quotes and line breaks inside quotes included. */
export function parseCsv(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c;
  }
  rows.at(-1).push(cell.replace(/\r$/, ''));
  const [head = [], ...rest] = rows.filter((r) => r.some((v) => v.trim()));
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

function row(entry, status) {
  // An entry of class_forms is { fields: {...}, created_at }; its "reply" field holds a phone number or an e-mail address.
  const flat = { ...(entry.fields && typeof entry.fields === 'object' ? entry.fields : {}), ...entry };
  const lower = Object.fromEntries(Object.entries(flat).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()]));
  const out = {};
  for (const [field, names] of Object.entries(NAMES)) out[field] = (names.map((n) => lower[n]).find(Boolean) ?? '').slice(0, 2000);
  if (!out.phone && !out.email && lower.reply) out[lower.reply.includes('@') ? 'email' : 'phone'] = lower.reply.slice(0, 200);
  out.phone = out.phone.replace(/^'(?=[+\d])/, ''); // the quote a spreadsheet export puts before a number
  out.status = status ?? (STATUSES.includes(out.status.toLowerCase()) ? out.status.toLowerCase() : 'new');
  return out;
}

/** The rows of a .json or .csv file, oldest first, so a person's first enquiry makes the lead. `status` overrides the file's own. */
export function readRows(name, text, status) {
  let list;
  if (/\.csv$/i.test(name)) list = parseCsv(text);
  else {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('it is not valid JSON. Use a .json or a .csv file.'); } // JSON.parse's own message quotes the file
    list = Array.isArray(data) ? data : [data?.entries, data?.leads, data?.rows, data?.items].find(Array.isArray);
    if (!list) throw new Error('it holds no list of entries.');
    list = list.map((e) => (e && typeof e === 'object' && e.value && typeof e.value === 'object' ? e.value : e)); // class storage's { id, value }
  }
  const stamp = (r) => (/^\d+$/.test(r.date) ? Number(r.date.padEnd(13, '0')) : Date.parse(r.date)) || 0;
  return list.filter((e) => e && typeof e === 'object').map((e) => row(e, status)).sort((a, b) => stamp(a) - stamp(b));
}

/** Sends the rows in small parts and counts the outcomes. In a dry run the platform keeps nothing, so two rows of one new person are matched here. */
export function importPlan(rows, call) {
  const counts = { new: 0, merged: 0, repeat: 0, old: 0, date: 0, contact: 0 };
  const known = new Set();
  let sent = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    let answer;
    try { answer = call(part); } catch { answer = { ok: false, error: 'The call to the platform failed. Check the AWS sign-in and run the command again.' }; }
    if (!answer.ok) return { counts, total: rows.length, sent, error: answer.error };
    for (const [outcome, person] of answer.rows) {
      const kind = outcome === 'new' && known.has(person) ? 'merged' : outcome;
      if (person) known.add(person);
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    sent += part.length;
  }
  return { counts, total: rows.length, sent, error: '' };
}

export function reportLines({ counts, total, sent, error }, { site, write }) {
  const lines = [`${write ? 'Import' : 'Dry run'} for ${site}: ${total} row${total === 1 ? '' : 's'} in the file.`,
    `  ${counts.new} new lead${counts.new === 1 ? '' : 's'}`,
    `  ${counts.merged} more from people who are already a lead (added to that lead)`,
    `  ${counts.repeat} imported before (nothing to do)`,
    `  ${counts.old} too old to keep`,
    `  ${counts.contact} without a usable phone number or e-mail address`,
    `  ${counts.date} without a usable date`];
  if (error) lines.push(`Stopped after ${sent} of ${total} rows. ${error}${write ? ' Running it again is safe: rows already imported are left alone.' : ''}`);
  else if (!write) lines.push('Nothing was kept. Add --write to import them.');
  else lines.push('Done. Nobody was sent an e-mail.');
  return lines;
}
