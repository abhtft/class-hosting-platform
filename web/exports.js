// The teacher's Exports tab and the shared download code (docs/EXPORTS.md). The server returns one CSV page at a time; the browser joins the pages,
// adds a byte-order mark so Excel reads UTF-8 (Hindi names, rupee signs), and saves the file. Nothing is stored on the server.
import { date, h, toast } from './common.js';

/** Fetch every page of one export. `call` is the portal's request function. Returns {csv, rows}. */
export async function collectExport(call, name, params = {}, onProgress = () => {}) {
  let csv = '';
  let rows = 0;
  let offset = 0;
  for (;;) {
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null)), offset: String(offset) });
    const page = await call(`/api/admin/exports/${name}?${q}`);
    csv += page.csv;
    rows += page.rows;
    onProgress(rows, page.total);
    if (page.next == null) return { csv, rows, total: page.total };
    offset = page.next;
  }
}

export const fileName = (name, today = new Date()) => `${name}-${today.toISOString().slice(0, 10)}.csv`;

export function saveCsv(name, csv) {
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: fileName(name) });
  document.body.append(a);
  a.click();
  a.remove();
}

/** One click: collect, save, say how many rows. `personal` adds the reminder that the file holds names and phone numbers. */
export async function download(call, name, { params = {}, personal = false, label = 'rows' } = {}) {
  try {
    const { csv, rows } = await collectExport(call, name, params, (n, total) => toast(`Collecting ${n} of ${total} ${label}…`));
    if (!rows) { toast('Nothing to export yet.'); return false; }
    saveCsv(name, csv);
    toast(`${rows} ${rows === 1 ? label.replace(/s$/, '') : label} exported.${personal ? ' The file holds names and phone numbers: keep it safe.' : ''}`);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

export function createExportsTab({ call, render }) {
  let data = null;
  let busy = '';

  async function load() {
    try { data = await call('/api/admin/exports'); } catch (e) { data = { failed: e.message }; }
    render();
  }

  async function run(entry, params = {}) {
    busy = entry.name;
    render();
    await download(call, entry.name, { params, personal: entry.personal, label: entry.name === 'sites-status' ? 'projects' : entry.name === 'leads-sites' ? 'sites' : 'leads' });
    busy = '';
    await load();
  }

  function card(entry) {
    const last = entry.last ? `Last downloaded ${date(entry.last.at)}, ${entry.last.rows} row${entry.last.rows === 1 ? '' : 's'}.` : 'Not downloaded yet.';
    const buttons = [h('button', { class: 'small', disabled: !!busy, onclick: () => run(entry) }, busy === entry.name ? 'Working…' : 'Download CSV')];
    if (entry.name === 'sites-status') buttons.push(h('button', { class: 'small', disabled: !!busy, title: 'Reads only the records: no site is requested, so nothing is marked Working or Not working', onclick: () => run(entry, { live: '0' }) }, 'Without the live check'));
    return h('div', { class: 'srow', style: 'display:block;padding:12px 16px' },
      h('div', {}, h('strong', {}, entry.title), ' ', entry.personal ? h('span', { class: 'pill expired' }, 'Has personal data') : h('span', { class: 'pill active' }, 'No personal data')),
      h('p', { class: 'small', style: 'margin:4px 0' }, entry.about),
      h('p', { class: 'small muted', style: 'margin:4px 0' }, `Columns: ${entry.columns.join(', ')}`),
      h('div', { class: 'btns' }, ...buttons, h('span', { class: 'small muted' }, last)));
  }

  function view() {
    if (!data) return [h('div', { class: 'empty' }, 'Loading…')];
    if (data.failed) return [h('div', { class: 'empty' }, data.failed)];
    return [h('p', { class: 'privacy small muted', style: 'margin:8px 16px' },
      `Files open in Excel and Google Sheets. They are made in your browser and kept nowhere else. No file holds a token or a password. Each download is logged without any personal data, at most ${data.limits.per_hour} an hour. Lead contacts are in the Leads tab too, with filters.`),
    ...data.exports.map(card)];
  }

  return { load, view };
}
