// Lead analytics on the teacher page (docs/LEADS.md): the Leads tab (every site's leads in one list, per-site numbers, sources, status, notes,
// CSV export, forget a person) and the switch in a project's drawer. Lead contents (names, phones, e-mails) appear only here and in the export.
import { ask, date, h, toast } from './common.js';
import { download } from './exports.js';

const STATUS_LABELS = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', won: 'Won', lost: 'Lost', spam: 'Spam' };
const TRIGGERS = [['scroll', 'Half-way down the page, or after the wait'], ['time', 'After the wait'], ['exit', 'When leaving the page (desktop), else half-way down'], ['button', 'Only the Enquire button, never by itself']];

function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-value' }, value), h('div', { class: 'tile-label' }, label), sub ? h('div', { class: 'small muted' }, sub) : null);
}

function waLink(lead) {
  const digits = (lead.phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const text = `Hello ${lead.name}, thank you for your enquiry${lead.interest ? ` about ${lead.interest}` : ''}.`;
  return h('a', { href: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener', class: 'small' }, 'WhatsApp');
}

function sourceOf(lead) {
  const u = lead.utm || {};
  if (u.utm_source) return [u.utm_source, u.utm_campaign].filter(Boolean).join(' / ');
  if (lead.click?.fbclid) return 'meta (click)';
  if (lead.click?.gclid) return 'google (click)';
  return lead.ref || 'direct';
}

export function createLeadsTab({ call, render, openDrawer, tokens }) {
  let data = null;
  let busy = false;
  const filter = { slug: '', status: '', q: '' };

  async function load() {
    busy = true;
    render();
    try {
      const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
      data = await call(`/api/admin/leads${qs ? `?${qs}` : ''}`);
    } catch (e) {
      data = { failed: e.message };
    }
    busy = false;
    render();
  }

  async function update(lead, body, message) {
    try {
      const { lead: next } = await call(`/api/admin/leads/${lead.id}`, { method: 'POST', body });
      Object.assign(lead, next);
      toast(message);
      render();
    } catch (e) {
      toast(e.message);
    }
  }

  async function editNotes(lead) {
    const r = await ask({ title: `Notes on ${lead.name}`, text: 'Only you see notes and tags.',
      fields: [{ name: 'tags', label: 'Tags (comma separated, for example hot, evening)', value: (lead.tags || []).join(', '), maxlength: 330 },
        { name: 'notes', label: 'Notes', type: 'textarea', value: lead.notes || '', maxlength: 1000 }], confirm: 'Save' });
    if (r) update(lead, { tags: r.tags, notes: r.notes }, 'Saved');
  }

  async function remove(lead) {
    const yes = await ask({ title: `Delete the lead of ${lead.name}?`, text: 'It is deleted at once and cannot be brought back.', confirm: 'Delete', danger: true });
    if (!yes) return;
    try {
      await call(`/api/admin/leads/${lead.id}`, { method: 'DELETE' });
      toast('Deleted');
      await load();
    } catch (e) {
      toast(e.message);
    }
  }

  async function forget() {
    const r = await ask({ title: 'Delete a person’s details everywhere', text: 'For a “please delete my details” request: every lead with this phone number or e-mail address is deleted on every site.',
      fields: [{ name: 'phone', label: 'Phone number', type: 'tel', maxlength: 20 }, { name: 'email', label: 'or e-mail address', type: 'email', maxlength: 120 }], confirm: 'Delete', danger: true });
    if (!r) return;
    try {
      const { deleted } = await call('/api/admin/leads/forget', { method: 'POST', body: r });
      toast(`${deleted} lead${deleted === 1 ? '' : 's'} deleted`);
      await load();
    } catch (e) {
      toast(e.message);
    }
  }

  async function exportCsv() {
    try {
      const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
      const { csv, rows } = await call(`/api/admin/leads/export${qs ? `?${qs}` : ''}`);
      const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `leads-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a);
      a.click();
      a.remove();
      toast(`${rows} lead${rows === 1 ? '' : 's'} exported. The file holds names and phone numbers: keep it safe.`);
    } catch (e) {
      toast(e.message);
    }
  }

  async function editNotice() {
    const c = data?.class || {};
    const r = await ask({ title: 'The notice on every lead card',
      text: 'The card always says the site may contact the visitor. Name your institute to add it, so you may contact them too. The separate, unticked box for news and offers is shown only when you switch it on here.',
      fields: [{ name: 'institute', label: 'Your institute’s name (shown on every card)', value: c.institute || '', maxlength: 80 },
        { name: 'privacy_url', label: 'Link to your privacy page (https://…, optional)', value: c.privacy_url || '', maxlength: 200 },
        { name: 'marketing', label: 'Offer “Also send me news and offers from …” (unticked box)', options: [['false', 'No'], ['true', 'Yes']], value: String(!!c.marketing) }],
      confirm: 'Save' });
    if (!r) return;
    try {
      await call('/api/admin/leads/settings', { method: 'POST', body: { institute: r.institute, privacy_url: r.privacy_url, marketing: r.marketing === 'true' } });
      toast('Notice saved. Open cards pick it up on the next page load.');
      await load();
    } catch (e) {
      toast(e.message);
    }
  }

  function view() {
    if (!data) return [h('div', { class: 'empty' }, 'Loading leads…')];
    if (data.failed) return [h('div', { class: 'empty' }, data.failed)];
    if (!data.available) return [h('div', { class: 'empty' }, 'Lead analytics is not set up on this server. Install it from your terminal with:  plan --enable leads  and then  apply <id>. Then switch it on for a project in its details.')];
    const all = data.sites.reduce((a, s) => ({ total: a.total + s.total, new: a.new + s.new, week: a.week + s.week, won: a.won + s.won }), { total: 0, new: 0, week: 0, won: 0 });
    const head = h('div', { class: 'tiles inner' },
      tile('Leads', all.total.toLocaleString(), `${data.sites.filter((s) => s.enabled).length} site${data.sites.filter((s) => s.enabled).length === 1 ? '' : 's'} collecting`),
      tile('New', all.new.toLocaleString(), 'not contacted yet'), tile('This week', all.week.toLocaleString()), tile('Won', all.won.toLocaleString()));
    const c = data.class || {};
    const notice = h('p', { class: 'privacy small muted' },
      `Cards say: “${c.institute ? `the site and ${c.institute}` : 'the site'} may contact you”${c.marketing ? ', with an unticked box for your news and offers' : ''}. Leads are kept ${data.retention_days} days. Students see their own numbers with masked contacts unless you unmask a project. `,
      h('button', { class: 'link-button small', onclick: editNotice }, 'Edit the notice…'));
    const siteSelect = h('select', { 'aria-label': 'Site', onchange: (e) => { filter.slug = e.target.value; load(); } },
      h('option', { value: '' }, 'All sites'), ...data.sites.map((s) => h('option', { value: s.slug, selected: s.slug === filter.slug }, `${s.slug} (${s.total})`)));
    const statusSelect = h('select', { 'aria-label': 'Status', onchange: (e) => { filter.status = e.target.value; load(); } },
      h('option', { value: '' }, 'Any status'), ...Object.entries(STATUS_LABELS).map(([v, l]) => h('option', { value: v, selected: v === filter.status }, l)));
    const search = h('input', { type: 'search', placeholder: 'Search name, phone, tag, campaign…', value: filter.q, 'aria-label': 'Search leads',
      onkeydown: (e) => { if (e.key === 'Enter') { filter.q = e.target.value; load(); } } });
    const bar = h('div', { class: 'btns', style: 'padding:12px 16px' }, siteSelect, statusSelect, search,
      h('button', { class: 'small', onclick: load }, 'Refresh'), h('button', { class: 'small', onclick: exportCsv }, 'Export CSV'),
      h('button', { class: 'small', title: 'Nine columns for calling people back; follows the site, status and search above', onclick: () => download(call, 'leads-short', { params: filter, personal: true }) }, 'Short CSV'),
      h('button', { class: 'small', title: 'One row per site: counts only, no contact details', onclick: () => download(call, 'leads-sites', { label: 'sites' }) }, 'Per-site CSV'),
      h('button', { class: 'small danger', onclick: forget }, 'Delete a person…'), busy ? h('span', { class: 'small muted' }, 'Loading…') : null);
    const sites = data.sites.length ? h('div', { class: 'stable' }, ...data.sites.map((s) => {
      const t = tokens().find((x) => x.slug === s.slug);
      return h('div', { class: 'srow', style: 'grid-template-columns: minmax(120px,1fr) 70px repeat(4, 80px) 150px' },
        h('button', { class: 'link-button', onclick: () => t && openDrawer(t.id), title: 'Open details' }, s.slug),
        s.enabled ? h('span', { class: 'pill active' }, 'On') : h('span', { class: 'pill offline' }, 'Off'),
        h('span', { class: 'small' }, `${s.total} leads`), h('span', { class: 'small' }, `${s.new} new`), h('span', { class: 'small' }, `${s.week} this week`),
        h('span', { class: 'small' }, `${s.won} won`), h('span', { class: 'small muted' }, s.last_at ? date(s.last_at) : 'none yet'));
    })) : h('div', { class: 'empty' }, 'No site collects leads yet. Open a project and switch “Lead card” on.');
    const sources = Object.keys(data.sources || {}).length ? h('p', { class: 'small muted', style: 'margin:8px 16px' }, 'Where leads came from: ',
      Object.entries(data.sources).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ')) : null;
    const rows = data.leads.map((lead) => h('div', { class: 'srow', style: 'grid-template-columns: 140px 90px minmax(140px,1.2fr) minmax(120px,1fr) 110px 120px auto' },
      h('span', { class: 'small' }, date(lead.created_at)),
      h('span', { class: 'small' }, lead.slug),
      h('span', {}, h('strong', {}, lead.name), lead.visits > 1 ? h('span', { class: 'small muted' }, ` ×${lead.visits}`) : null,
        lead.tags?.length ? h('div', { class: 'small muted' }, lead.tags.map((t) => `#${t}`).join(' ')) : null,
        lead.note ? h('div', { class: 'small muted' }, `“${lead.note}”`) : null),
      h('span', { class: 'small' }, lead.phone ? h('a', { href: `tel:${lead.phone}` }, lead.phone) : null, lead.phone && lead.email ? h('br') : null,
        lead.email ? h('a', { href: `mailto:${lead.email}` }, lead.email) : null, lead.marketing ? h('div', { class: 'muted' }, 'ok to send offers') : null),
      h('span', { class: 'small' }, (lead.interests || []).join(', ') || '—'),
      h('span', { class: 'small muted', title: lead.page || '' }, sourceOf(lead)),
      h('span', { class: 'btns' },
        h('select', { 'aria-label': `Status of ${lead.name}`, onchange: (e) => update(lead, { status: e.target.value }, `Marked ${STATUS_LABELS[e.target.value].toLowerCase()}`) },
          ...Object.entries(STATUS_LABELS).map(([v, l]) => h('option', { value: v, selected: v === lead.status }, l))),
        waLink(lead), h('button', { class: 'small', onclick: () => editNotes(lead) }, 'Notes…'), h('button', { class: 'small danger', onclick: () => remove(lead) }, 'Delete'))));
    const list = rows.length ? [h('div', { class: 'stable' }, ...rows)] : [h('div', { class: 'empty' }, 'No leads for this filter yet.')];
    const cut = data.cut ? h('p', { class: 'small muted', style: 'margin:8px 16px' }, `Showing the newest ${data.leads.length} of ${data.total}. Choose a site or a status to see older ones.`) : null;
    // A visitor who deleted their account in a student's app also removed their leads on that site: the tab says when, never who (EU3)
    const removed = (data.removed || []).length ? h('div', { class: 'stable', 'aria-label': 'Deleted on request' },
      ...data.removed.slice(0, 20).map((r) => h('div', { class: 'srow', style: 'grid-template-columns: 140px 90px 1fr' },
        h('span', { class: 'small' }, date(r.at)), h('span', { class: 'small' }, r.slug),
        h('span', { class: 'small muted' }, `Deleted on request: ${r.count} lead${r.count === 1 ? '' : 's'} removed when the visitor deleted their account`)))) : null;
    return [head, notice, sites, sources, bar, ...list, cut, removed];
  }

  return { load, view };
}

/** The switch and the card's texts in a project's drawer. */
export function leadsFeature(t, { live, call, reload, feature, openTab }) {
  const l = t.leads;
  const btn = (label, fn, cls = '') => h('button', { class: `small ${cls}`, onclick: fn }, label);
  const post = async (body, message) => {
    try {
      const data = await call(`/api/admin/tokens/${t.id}/leads`, { method: 'POST', body });
      toast(data.pages ? `${message} (${data.pages} page${data.pages === 1 ? '' : 's'} updated)` : message);
      await reload();
    } catch (e) {
      toast(e.message);
    }
  };
  const edit = async () => {
    const r = await ask({ title: `Lead card on ${t.slug}`, text: 'A small card in the corner of the site, never full-screen. It opens by itself at most once a week per visitor.',
      fields: [{ name: 'business', label: 'Who contacts the visitor (the site’s business name)', value: l.business, maxlength: 80, placeholder: t.url.replace('https://', '').replace(/\/$/, '') },
        { name: 'heading', label: 'Heading', value: l.heading, maxlength: 80, required: true },
        { name: 'intro', label: 'One line under it', value: l.intro, maxlength: 200 },
        { name: 'interests', label: '“Interested in” choices, comma separated (empty: no choice)', value: (l.interests || []).join(', '), maxlength: 330 },
        { name: 'trigger', label: 'When it opens by itself', options: TRIGGERS, value: l.trigger },
        { name: 'delay', label: 'Wait (seconds)', type: 'number', value: l.delay, min: 5, max: 120, required: true }], confirm: 'Save' });
    if (r) post({ ...r, delay: Number(r.delay) }, 'Lead card saved');
  };
  const hint = l.enabled ? `Collecting · ${l.unmask ? 'students see full contacts' : 'students see masked contacts'}` : 'A small enquiry card on the site; leads go to your Leads tab';
  const body = [
    h('dl', { class: 'facts' }, h('dt', {}, 'Heading'), h('dd', {}, l.heading), h('dt', {}, 'Interested in'), h('dd', {}, (l.interests || []).join(', ') || 'no choice'),
      h('dt', {}, 'Opens'), h('dd', {}, (TRIGGERS.find(([v]) => v === l.trigger) || [, l.trigger])[1])),
    h('div', { class: 'btns' }, btn('Edit card…', edit), btn(l.unmask ? 'Mask contacts for students' : 'Show students full contacts', () => post({ unmask: !l.unmask }, l.unmask ? 'Students now see masked contacts' : 'Students now see full contacts')),
      openTab ? btn('Open Leads tab', openTab) : null),
    h('p', { class: 'privacy small muted' }, 'Switching on adds one script line to the site’s pages at once (a page can opt out with <meta name="lead-widget" content="off">); switching off removes it. Forms marked data-lead open the card too.')];
  return feature({ title: 'Lead card', hint, on: !!l.enabled, disabled: !live, onToggle: () => post({ enabled: !l.enabled }, l.enabled ? `Lead card off for ${t.slug}` : `Lead card on for ${t.slug}`), body });
}
