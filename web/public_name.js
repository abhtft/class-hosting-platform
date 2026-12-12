// The "Public address" section of the teacher's project drawer (docs/PUBLIC_NAME.md): the project keeps its real name for good, and the
// teacher can give it a second, public name that serves the same site. Both addresses work. Posts to /api/admin/tokens/{id}/public-name.
import { ask, copyText, h, toast } from './common.js';

const shown = (url) => String(url || '').replace('https://', '').replace(/\/$/, '');

export function publicNameSection(t, { live, call, reload }) {
  const save = async (name, message) => {
    try {
      await call(`/api/admin/tokens/${t.id}/public-name`, { method: 'POST', body: { name } });
      toast(message);
      await reload();
    } catch (e) {
      toast(e.message);
    }
  };
  const choose = async () => {
    const r = await ask({
      title: t.alias ? `Change the public name of ${t.slug}` : `Give ${t.slug} a public name`,
      text: 'The site is copied to the new address. Both the new address and the old one keep working, and nothing the student has (files, storage, backend, token, repo) changes. 1 to 30 lowercase letters, digits or hyphens.',
      fields: [{ name: 'name', label: 'Public name', value: t.alias || '', required: true, maxlength: 30, placeholder: 'for example basera' }],
      confirm: t.alias ? 'Change' : 'Set public name',
    });
    if (r) save(String(r.name || '').trim().toLowerCase(), `Public name set. ${t.slug} is also at the new address.`);
  };
  const remove = async () => {
    const r = await ask({ title: `Remove the public name ${t.alias}?`, text: `${shown(t.url)} stops working. The real address ${shown(t.original_url)} keeps working.`, confirm: 'Remove', danger: true });
    if (r) save('', 'Public name removed');
  };
  const link = (url) => h('a', { href: url, target: '_blank', rel: 'noopener' }, shown(url));
  const btn = (label, fn, cls = '') => h('button', { class: `small ${cls}`, onclick: fn }, label);
  return h('section', { class: 'feature on' },
    h('h3', {}, 'Public address'),
    h('div', { class: 'small muted' }, t.alias ? 'Students see the public name. The real address still works.' : 'Give the project a nicer name than the one it started with. Nothing else changes.'),
    h('dl', { class: 'facts' },
      h('dt', {}, t.alias ? 'Public' : 'Address'), h('dd', {}, link(t.url)),
      t.alias ? [h('dt', {}, 'Real name'), h('dd', {}, link(t.original_url))] : null),
    live ? h('div', { class: 'btns' },
      btn(t.alias ? 'Change public name…' : 'Set public name…', choose),
      t.alias ? btn('Copy public link', () => copyText(t.url)) : null,
      t.alias ? btn('Remove public name…', remove, 'danger') : null) : null);
}
