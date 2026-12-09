// Teacher page: a project's master token, shown again (lambda/master_token.py, docs/future/MASTER_TOKEN_PLAN.md).
// Masked by default (the page is often on a projector). Show asks the server for this one project's token and masks it again after
// REMASK_MS; Copy asks the server and copies without showing it. The token is never kept on the page after that, and the project list
// never carries it. Projects made before tokens were kept, Google-made projects and revoked projects say why there is nothing to show.
import { copyText, date, h, toast } from './common.js';

export const REMASK_MS = 30000;
const DOTS = '••••••••••••••••••';

const fetchToken = async (call, t) => (await call(`/api/admin/tokens/${t.id}/token`, { method: 'POST' })).token;

/** Why a project has no token to show, or null when it has one. */
export function noTokenReason(t) {
  if (t.kind === 'personal') return 'none: each person has their own';
  if (!t.token_stored) return 'Not stored: this project was made before tokens were kept. If it is lost, revoke the project and make a new one.';
  if (!t.token_viewable) return 'Revoked: the token no longer signs in, so it is not shown.';
  return null;
}

/**
 * The token row of one project. `call` is the teacher page's API call; `message(token)` (optional) gives the text for
 * "Copy message for the student". `compact` is the card's version (no message button, no "last shown").
 */
export function tokenRow(t, { call, message = null, compact = false }) {
  const reason = noTokenReason(t);
  if (reason) {
    if (compact && t.kind === 'personal') return null;
    const short = !t.token_stored ? 'not stored' : 'revoked, not shown';
    return h('div', { class: 'token-row small muted' }, compact ? `Token …${t.hint} · ${short}` : t.kind === 'personal' ? reason : `…${t.hint} · ${reason}`);
  }
  const text = h('code', { class: 'token-text', 'aria-live': 'polite' }, `mds_${DOTS}${t.hint}`);
  let timer = null;
  const mask = () => {
    clearTimeout(timer);
    text.textContent = `mds_${DOTS}${t.hint}`;
    showBtn.textContent = 'Show';
  };
  const failed = (e) => toast(e.message || 'The token could not be shown.');
  const showBtn = h('button', { class: 'small', 'aria-label': `Show the token of ${t.student_name || t.slug}`, onclick: async () => {
    if (showBtn.textContent === 'Hide') return mask();
    try {
      text.textContent = await fetchToken(call, t);
      showBtn.textContent = 'Hide';
      timer = setTimeout(mask, REMASK_MS);
    } catch (e) { failed(e); }
  } }, 'Show');
  const copyBtn = h('button', { class: 'small', 'aria-label': `Copy the token of ${t.student_name || t.slug}`, onclick: async () => {
    try {
      await copyText(await fetchToken(call, t));
      toast('Token copied');
    } catch (e) { failed(e); }
  } }, 'Copy');
  const messageBtn = message && !compact ? h('button', { class: 'small', onclick: async () => {
    try {
      await copyText(message(await fetchToken(call, t)));
      toast('Message copied');
    } catch (e) { failed(e); }
  } }, 'Copy message for the student') : null;
  const last = !compact && t.token_shown_at ? h('div', { class: 'small muted' }, `Last shown ${date(t.token_shown_at)}`) : null;
  return h('div', { class: 'token-row' }, h('div', { class: 'token-line' }, text, showBtn, copyBtn, messageBtn), last);
}
