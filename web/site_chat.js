// Studio chat on client sites in the teacher's project drawer (docs/SITE_CHAT.md): the switch, the business bot that answers the site (set in Studio,
// read only here) and what the site says about its audience. The status is read when the drawer opens (GET .../studio-chat) and kept per project
// until the switch changes. Nothing here shows what visitors wrote: the platform keeps none of it.
import { h, toast } from './common.js';

const status = new Map(); // project id -> { data } or { loading } or { failed }

/** Read one project's status once; `then` redraws the drawer when it arrives. */
export function loadStatus(t, call, then) {
  if (status.has(t.id)) return;
  status.set(t.id, { loading: true });
  call(`/api/admin/tokens/${t.id}/studio-chat`).then((data) => { status.set(t.id, { data }); then(); })
    .catch(() => { status.set(t.id, { failed: true }); then(); });
}

export function hintText(c, s) {
  if (s?.loading || !s) return 'Checking which bot answers this site…';
  if (s.failed) return 'The status could not be read. Reload the page.';
  const d = s.data;
  if (d.under18 === true) return 'This site says people under 18 may use it, so the chat stays off';
  if (!d.bot) return 'No bot answers this site yet: in Studio, add it to an agent under Show on websites';
  return c.enabled ? `On · answered by ${d.bot.name} (${d.bot.business})` : `A chat bubble answered by ${d.bot.name} (${d.bot.business})`;
}

export function siteChatFeature(t, { live, call, reload, redraw, feature }) {
  loadStatus(t, call, redraw);
  const c = t.site_chat;
  const s = status.get(t.id);
  const d = s?.data;
  const toggle = async () => {
    try {
      const data = await call(`/api/admin/tokens/${t.id}/studio-chat`, { method: 'POST', body: { enabled: !c.enabled } });
      const message = c.enabled ? `Studio chat off for ${t.slug}` : `Studio chat on for ${t.slug}`;
      toast(data.pages ? `${message} (${data.pages} page${data.pages === 1 ? '' : 's'} updated)` : message);
      status.delete(t.id);
      await reload();
    } catch (e) {
      toast(e.message);
    }
  };
  const canTurnOn = d && d.bot && d.under18 !== true;
  const body = [
    h('dl', { class: 'facts' },
      h('dt', {}, 'Bot'), h('dd', {}, d?.bot ? `${d.bot.name} (business ${d.bot.business})` : 'none linked'),
      h('dt', {}, 'Audience'), h('dd', {}, d?.audience_note || '…')),
    h('p', { class: 'privacy small muted' }, 'Switching on adds one script line to the site’s pages at once (a page can opt out with <meta name="studio-chat" content="off">); switching off removes it. '
      + 'Visitors’ messages are answered and not kept. The bot and its answers are set by the business in Studio.')];
  return feature({ title: 'Studio chat', hint: hintText(c, s), on: !!c.enabled, disabled: !live || (!c.enabled && !canTurnOn), onToggle: toggle, body });
}
