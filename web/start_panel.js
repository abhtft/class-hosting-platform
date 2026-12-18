// The "You're approved. Start building." panel on a person's project card (docs/BETA_ONBOARDING.md). It asks one thing, phone or
// computer, and shows the steps for that door: the Claude connector on a phone, the starter kit on a computer. It shows until the first
// publish, then folds to one line. Nothing here calls the API except a read of the connector's public discovery address, and no token
// is ever put in a link or in the page: the person copies their token from the card's own token row.
import { copyText, h } from './common.js';
import { KIT_FILES, setupCommand } from './github.js';

const DOOR_KEY = 'start-door-';
const remembered = {
  get(id) { try { return localStorage.getItem(DOOR_KEY + id) || ''; } catch { return ''; } },
  set(id, door) { try { localStorage.setItem(DOOR_KEY + id, door); } catch { /* storage unavailable: the choice is asked again next time */ } },
};

/** True once the project was published anywhere: the live site, or the preview (a candidate or a Make live in the history). */
export function published(site) {
  const r = site.release || {};
  return Boolean(site.last_deploy_at || (r.available && ((r.history || []).length || Object.keys(r.candidate || {}).length)));
}

/** What the panel shows, without a browser, so it can be tested. */
export function startPlan(site, { connector = false, door = '' } = {}) {
  if (!site || site.status === 'revoked' || site.archived) return { kind: 'none' };
  const preview = Boolean(site.release && site.release.available);
  return { kind: published(site) ? 'folded' : 'open', door: door === 'phone' || door === 'computer' ? door : '', preview, connector: Boolean(connector) };
}

/** The steps for each door, as plain text items (code parts marked with backticks are shown as code). */
export function doorSteps(plan, origin) {
  const portal = String(origin || '').replace(/\/$/, '');
  const finish = plan.preview
    ? 'Open your preview address, check it, then press Make live on this card. Your live site changes only when you press it.'
    : 'Open your site address to see it.';
  if (plan.door === 'phone') {
    if (!plan.connector) {
      return { ready: false, steps: ['Building from a phone is not switched on for this platform yet. Use a computer for now, or ask your teacher when it will be ready.'] };
    }
    return { ready: true, address: `${portal}/mcp`, steps: [
      'In the Claude app or on claude.ai: Settings, Connectors, Add custom connector. Paste the address below.',
      'Press Connect. A page of this portal opens: paste your token there (Copy, under Your token on this card). Never paste it into a chat.',
      'In a new chat, switch the connector on and say what to build, for example `Build me a one-page site about my classes`. Claude saves your pages and publishes them.',
      finish,
    ], note: 'Pages made in a chat are plain HTML, CSS and JavaScript. Claude’s Free plan allows one custom connector.' };
  }
  if (plan.door === 'computer') {
    return { ready: true, steps: [
      'Download the starter kit and unzip it.',
      'Open the folder in Claude Code, Antigravity, Cursor or VS Code and tell the AI what to build. The kit’s `AGENTS.md` and `PROMPTS.md` guide it.',
      'In the folder run `npm run login` and paste your token (Copy, under Your token on this card).',
      'Run `npm run deploy`, or tell the AI `publish my site`.',
      finish,
    ], note: 'You do not need GitHub. If you want history and auto-deploy, see Other ways.' };
  }
  return { ready: false, steps: [] };
}

const text = (line) => line.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part));

function doorBody(site, plan, origin) {
  const d = doorSteps(plan, origin);
  const parts = [h('ol', {}, d.steps.map((s) => h('li', {}, text(s))))];
  if (plan.door === 'phone' && d.ready) {
    parts.unshift(h('div', { class: 'btns', style: 'align-items:center' }, h('div', { class: 'secret' }, d.address),
      h('button', { class: 'small', type: 'button', onclick: () => copyText(d.address) }, 'Copy the address')));
  }
  if (plan.door === 'computer') {
    parts.unshift(h('div', { class: 'btns' }, h('a', { class: 'btn primary small', href: KIT_FILES.zip, download: 'class-platform-starter.zip' }, 'Download the starter kit')));
  }
  if (d.note) parts.push(h('div', { class: 'small muted' }, d.note));
  return parts;
}

function otherWays(origin) {
  const command = setupCommand(origin);
  return h('details', { class: 'path' }, h('summary', {}, 'Other ways'),
    h('div', { class: 'path-body' },
      h('p', { class: 'small muted', style: 'margin:0' }, 'Connect your AI editor with one command (needs Node). It asks for your token and adds the class tools.'),
      h('div', { class: 'secret' }, command),
      h('div', { class: 'btns' }, h('button', { class: 'small', type: 'button', onclick: () => copyText(command) }, 'Copy the command')),
      h('p', { class: 'small muted', style: 'margin:0' }, 'Auto-deploy from your own GitHub repository: press Open, then see Start here.')));
}

/** The panel itself, or null. `connector` says whether the platform's Claude connector answers. */
export function startPanel(site, { connector = false, origin = (typeof location !== 'undefined' ? location.origin : '') } = {}) {
  const first = startPlan(site, { connector, door: remembered.get(site.id) });
  if (first.kind === 'none') return null;
  const box = h('div', { class: 'stack start-panel' });
  const draw = (door) => {
    const plan = startPlan(site, { connector, door });
    const choose = (value) => () => { remembered.set(site.id, value); draw(value); };
    const pick = (value, label) => h('button', { type: 'button', class: `small${plan.door === value ? ' primary' : ''}`, 'aria-pressed': String(plan.door === value), onclick: choose(value) }, label);
    const inner = [
      h('div', { class: 'small' }, 'Where will you build?'),
      h('div', { class: 'btns', role: 'group', 'aria-label': 'Phone or computer?' }, pick('phone', 'Phone (Claude app)'), pick('computer', 'Computer')),
      plan.door ? doorBody(site, plan, origin) : null,
      otherWays(origin)];
    if (plan.kind === 'folded') {
      box.replaceChildren(h('details', { class: 'path' }, h('summary', {}, 'How to build and publish'), h('div', { class: 'path-body' }, inner)));
    } else {
      box.replaceChildren(h('div', { class: 'notice ok' }, h('strong', {}, 'You’re approved. Start building.')), ...inner);
    }
  };
  draw(first.door);
  return box;
}

/** Whether the platform's Claude connector is switched on: its public discovery address answers (404 while the switch is off). */
export async function connectorOn() {
  try {
    const r = await fetch('/.well-known/oauth-authorization-server', { headers: { Accept: 'application/json' } });
    return r.ok;
  } catch {
    return false;
  }
}
