// The student's settings table: what the teacher set for this project, read-only, with a request button on each row.
// A request only asks the teacher; nothing changes until they approve it on their side.
import { ask, date, fill, h, toast, usd } from './common.js';

/** Shows the card with the "Settings and requests" button. `call` is the student API call; `onChanged(token)` gets the token view after a request. */
export function renderLimits(box, token, { call, onChanged }) {
  if (!token.settings) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const waiting = token.settings.requests.filter((r) => r.state === 'pending').length;
  fill(box, h('div', { class: 'row' },
    h('div', { style: 'min-width:0' },
      h('strong', {}, 'My settings and requests'),
      h('div', { class: 'small muted' }, `What your teacher set for this project${waiting ? ` · ${waiting} request${waiting === 1 ? '' : 's'} waiting` : ''}`)),
    h('button', { type: 'button', class: 'small', onclick: () => openTable(token, { call, onChanged }) }, 'Settings and requests')));
}

/** The text a value is shown as. The unit and the whole-number rule come from the server's row. */
export function shown(row) {  // used by the teacher's inbox too
  if (row.kind === 'switch') return row.value ? 'On' : 'Off';
  if (row.kind === 'date') return date(row.value);
  if (row.value === null || row.value === undefined) return '—';
  if (row.unit === 'usd') return usd(row.value);
  if (row.kind === 'number') return Number(row.value).toLocaleString();
  return String(row.value);
}

function openTable(start, { call, onChanged }) {
  let latest = start;
  const dialog = h('dialog', { class: 'settings-dialog', 'aria-labelledby': 'settings-title' });

  const requestOne = async (row) => {
    const fields = [{ name: 'note', label: 'Note (optional)', maxlength: 300, placeholder: 'e.g. I need this for my final project' }];
    if (row.kind === 'number') {
      fields.unshift({ name: 'value', label: `New value (from ${shown({ ...row, value: row.minimum })} to ${shown({ ...row, value: row.maximum })})`,
        type: 'number', min: row.minimum, max: row.maximum, step: row.integer ? '1' : '0.01', value: row.value, required: true });
    }
    const text = row.kind === 'switch' ? 'Your teacher decides whether to switch this on.' : `Now: ${shown(row)}. Your teacher will approve or decline.`;
    const answer = await ask({ title: row.kind === 'switch' ? `Ask to switch on: ${row.label}` : `Request change: ${row.label}`, text, fields, confirm: 'Send request' });
    if (!answer) return;
    const body = { setting: row.key, note: answer.note || '' };
    if (row.kind === 'number') body.value = Number(answer.value);
    try {
      const { token: next } = await call('/api/student/limit-requests', { method: 'POST', body });
      latest = next;
      onChanged(next);
      paint();
      toast('Request sent to your teacher');
    } catch (e) {
      toast(e.message);
    }
  };

  const actionFor = (row) => {
    if (row.pending) return h('span', { class: 'small muted' }, `Asked ${shown({ ...row, value: row.pending.value })} · waiting`);
    if (!row.requestable) return null;
    return h('button', { type: 'button', class: 'small', onclick: () => requestOne(row) }, row.kind === 'switch' ? 'Ask to switch on' : 'Request change');
  };

  const groupRows = (rows) => {
    const groups = [];
    for (const row of rows) {
      let group = groups.find((g) => g.name === row.group);
      if (!group) groups.push((group = { name: row.group, rows: [] }));
      group.rows.push(row);
    }
    return groups.flatMap((group) => [
      h('tr', { class: 'group-row' }, h('th', { colspan: 4, scope: 'colgroup' }, group.name)),
      ...group.rows.map((row) => h('tr', {},
        h('td', {}, row.label),
        h('td', {}, shown(row)),
        h('td', {}, row.kind === 'number' ? shown({ ...row, value: row.maximum }) : ''),
        h('td', {}, actionFor(row)))),
    ]);
  };

  const history = (requests, rows) => {
    if (!requests.length) return null;
    const label = (key) => rows.find((r) => r.key === key)?.label || key;
    const outcome = (r) => {
      if (r.state === 'pending') return 'waiting for your teacher';
      if (r.state === 'approved') return `approved on ${date(r.resolved_at)}`;
      return `declined${r.reason ? `: “${r.reason}”` : ''}`;
    };
    const asked = (r) => (r.setting.startsWith('feature.') ? 'switch on' : shown({ kind: 'number', value: r.value, unit: r.setting === 'ai.defaultLimitUsd' ? 'usd' : null }));
    return h('div', { class: 'stack', style: 'gap:6px' },
      h('strong', {}, 'Your requests'),
      requests.map((r) => h('div', { class: 'small' }, `${label(r.setting)}: ${asked(r)} · ${outcome(r)}`)));
  };

  const paint = () => {
    const rows = latest.settings.rows;
    fill(dialog, h('form', { method: 'dialog', class: 'stack' },
      h('h2', { id: 'settings-title' }, 'My settings'),
      h('p', { class: 'muted', style: 'margin:0' }, 'Set by your teacher. This table is read-only. To change a limit, press Request change, and your teacher decides.'),
      h('table', { class: 'settings-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Setting'), h('th', {}, 'Your value'), h('th', {}, 'Most you can ask for'), h('th', {}, ''))),
        h('tbody', {}, groupRows(rows))),
      history(latest.settings.requests, rows),
      h('div', { class: 'btns' }, h('button', { type: 'submit', class: 'primary' }, 'Close'))));
  };

  paint();
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
