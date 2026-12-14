// The portal's "Send feedback" form (student, teacher and help pages): type, area, summary, details, an optional screenshot and,
// when ticked, the current screen's details. The server side is lambda/feedback.py. Screenshots go straight from the browser to
// S3 with a short-lived upload form; only signed-in people can attach one. No dependencies, no build step.
import { api, ApiError, date, h, session, toast } from './common.js';

export const TYPES = [['bug', 'Bug'], ['idea', 'Idea'], ['ux', 'UX'], ['other', 'Other']];
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_SUMMARY = 140;
export const MAX_DETAILS = 2000;

/** The screens of each page. `id` is the element (or tab) the area is about; the first one is the fallback. */
export const AREAS = {
  student: [['status', 'Overview'], ['deploy', 'Publish'], ['settings', 'Settings'], ['leads', 'Leads'], ['guide', 'Guide'], ['domain', 'Domain'],
    ['backend', 'Backend'], ['playground', 'Playground'], ['github', 'GitHub'], ['google-account', 'My projects'], ['other', 'Other']],
  teacher: [['students', 'Projects'], ['preview', 'Student view'], ['requests', 'Requests'], ['feedback', 'Feedback'], ['leads', 'Leads'], ['storage', 'Storage'],
    ['library', 'Library'], ['traces', 'Traces'], ['projects', 'Files'], ['google', 'Google'], ['worker', 'Worker'], ['usage', 'Usage'], ['other', 'Other']],
  help: [['how-it-works', 'How it works'], ['student-help', 'Student portal'], ['teacher-help', 'Teacher portal'], ['other', 'Other']],
};

const labelOf = (page, id) => (AREAS[page] || []).find(([key]) => key === id)?.[1] || '';

/** Which area the person is looking at now: the selected tab on the teacher page, else the listed section most in view. */
export function currentArea(page, doc = globalThis.document, win = globalThis.window) {
  const areas = AREAS[page] || [];
  if (!areas.length || !doc) return '';
  if (page === 'teacher') {
    const tab = doc.querySelector('[role="tab"][aria-selected="true"]');
    const id = tab?.id?.replace(/^tab-/, '');
    if (id && labelOf(page, id)) return id;
  }
  // at the top of the page the first section shown is the screen; further down, the section that fills most of the window
  const height = win?.innerHeight || 800;
  const atTop = (win?.scrollY || 0) < 40;
  let best = '', bestSeen = 0;
  for (const [id] of areas) {
    const el = doc.getElementById(id);
    if (!el || el.classList?.contains('hidden') || !el.getBoundingClientRect) continue;
    const r = el.getBoundingClientRect();
    const seen = Math.min(r.bottom, height) - Math.max(r.top, 0);
    if (seen > 0 && atTop) return id;
    if (seen > bestSeen) { best = id; bestSeen = seen; }
  }
  return best || areas[0][0];
}

/** Project, screen and window size, sent only when "Include current screen details" is ticked. */
export function screenDetails({ page, area, project, win = globalThis.window }) {
  const out = { screen: `${page}#${area || 'other'}` };
  if (project) out.project = String(project).slice(0, 80);
  if (win?.innerWidth && win?.innerHeight) out.viewport = `${Math.round(win.innerWidth)}x${Math.round(win.innerHeight)}`;
  return out;
}

/** Why a picked file cannot be attached, or '' when it can. */
export function imageProblem(file) {
  if (!file) return 'No image found.';
  if (!IMAGE_TYPES.includes(file.type)) return 'Use a PNG, JPEG or WebP image.';
  if (file.size > MAX_IMAGE_BYTES) return 'That image is larger than 5 MB.';
  if (!file.size) return 'That image is empty.';
  return '';
}

/** The request body the form sends (kept apart from the DOM so the tests can check it). */
export function feedbackBody({ page, type, area, summary, details, includeContext, context, image }) {
  const body = { page, type, area: labelOf(page, area) || area || '', summary: String(summary || '').trim(), details: String(details || '').trim() };
  if (includeContext && context) body.context = context;
  if (image) body.image = image;
  return body;
}

const signedIn = () => Boolean(session('student') || session('teacher') || session('user'));
const roleNow = () => (session('student') ? 'student' : session('teacher') ? 'teacher' : session('user') ? 'user' : undefined);
const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const svg = (paths) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('width', '18'); el.setAttribute('height', '18'); el.setAttribute('aria-hidden', 'true');
  el.setAttribute('fill', 'none'); el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '2'); el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
  for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); el.append(p); }
  return el;
};
const ICON_CHAT = ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M12 7v6', 'M9 10h6'];
const ICON_INBOX = ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'];
const ICON_IMAGE = ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15l-5-5L5 21'];
const ICON_UPLOAD = ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12'];
const ICON_SEND = ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4z'];

/** Upload one screenshot: ask the portal for an upload form, then send the file straight to S3. Returns the S3 key. */
async function uploadImage(file) {
  const student = Boolean(session('student'));
  const form = await api(student ? '/api/student/feedback/upload' : '/api/feedback/upload',
    { method: 'POST', role: roleNow(), body: { content_type: file.type, size: file.size } });
  const data = new FormData();
  for (const [k, v] of Object.entries(form.upload.fields)) data.append(k, v);
  data.append('file', file);
  let res;
  try {
    res = await fetch(form.upload.url, { method: 'POST', body: data });
  } catch {
    res = null;
  }
  if (!res || !res.ok) throw new ApiError(res?.status || 0, 'The screenshot could not be uploaded. Remove it to send without it, or try again.');
  return form.key;
}

/** The student's own feedback, newest first (opened from the Inbox button). */
function studentInbox(items) {
  const dialog = h('dialog', { class: 'fb-dialog', 'aria-labelledby': 'fb-inbox-title' },
    h('div', { class: 'fb-head' }, h('div', {}, h('h2', { id: 'fb-inbox-title' }, 'Your feedback'),
      h('p', { class: 'small muted', style: 'margin:0' }, 'What you sent and whether it has been handled.'))),
    items.length ? h('div', { class: 'fb-list' }, items.map((x) => h('div', { class: 'fb-row' },
      h('div', {}, h('span', { class: `fb-type fb-${x.type}` }, (TYPES.find(([k]) => k === x.type) || [0, 'Other'])[1]), ' ',
        h('strong', {}, x.summary), x.has_image ? h('span', { class: 'small muted' }, ' · screenshot') : null),
      h('div', { class: 'small muted' }, `${x.area ? `${x.area} · ` : ''}${date(x.created_at)} · `, x.done ? 'Done' : 'Open'),
      x.reply ? h('p', { class: 'fb-reply small' }, h('strong', {}, 'Teacher’s reply: '), x.reply.text) : null)))
      : h('div', { class: 'empty' }, 'Nothing sent yet.'),
    h('div', { class: 'btns' }, h('button', { type: 'button', onclick: () => dialog.close() }, 'Close')));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * Feedback button for portal pages. Options:
 *  page      'student' | 'teacher' | 'help'
 *  project   () => the project the person is in (sent with screen details), optional
 *  onInbox   () => called by the teacher's Inbox button (opens the Feedback tab), optional
 */
export function feedbackButton({ page, label = 'Feedback', cls = '', project, onInbox } = {}) {
  return h('button', { type: 'button', class: cls, onclick: () => openFeedback({ page, project, onInbox }) }, label);
}

export function openFeedback({ page, project, onInbox } = {}) {
  const areaNow = currentArea(page);
  const context = screenDetails({ page, area: areaNow, project: typeof project === 'function' ? project() : project });
  const canAttach = signedIn();
  let image = null; // the picked File
  let previewUrl = '';

  const error = h('div', { class: 'error', role: 'alert' });
  const summary = h('input', { name: 'summary', required: true, maxlength: MAX_SUMMARY, autocomplete: 'off', placeholder: 'Short description, e.g. Publish button wraps on narrow screens' });
  const details = h('textarea', { name: 'details', rows: 4, maxlength: MAX_DETAILS, placeholder: 'Add any extra context or notes…' });
  const area = h('select', { name: 'area' }, (AREAS[page] || [['other', 'Other']]).map(([id, text]) => h('option', { value: id, selected: id === areaNow }, text)));
  const types = h('div', { class: 'fb-seg', role: 'radiogroup', 'aria-label': 'Type' },
    TYPES.map(([value, text], i) => h('label', {}, h('input', { type: 'radio', name: 'type', value, checked: i === 0 }), h('span', {}, text))));
  const include = h('input', { type: 'checkbox', name: 'include', checked: true });
  const describe = (screen) => [context.project ? `Project: ${context.project}` : 'Project: none', `Screen: ${screen}`, context.viewport ? context.viewport.replace('x', '×') : null].filter(Boolean).join(' · ');
  const contextLine = h('span', { class: 'small muted', style: 'display:block' }, describe(context.screen));
  area.addEventListener('change', () => { contextLine.textContent = describe(`${page}#${area.value}`); });

  const fileInput = h('input', { type: 'file', accept: IMAGE_TYPES.join(','), class: 'hidden', 'aria-label': 'Choose image' });
  const dropText = h('div', { class: 'fb-drop-text' }, svg(ICON_IMAGE), h('span', {}, 'Drop a PNG, JPEG, or WebP (up to 5 MB), paste from clipboard, or'));
  const chooseBtn = h('button', { type: 'button', class: 'small', onclick: () => fileInput.click() }, svg(ICON_UPLOAD), 'Choose image');
  const preview = h('div', { class: 'fb-preview hidden' });
  const drop = h('div', { class: `fb-drop${canAttach ? '' : ' fb-drop-off'}`, tabindex: canAttach ? 0 : -1 },
    canAttach ? [dropText, chooseBtn, preview] : h('span', { class: 'small muted' }, 'Sign in to attach a screenshot.'));

  const setImage = (file) => {
    const problem = imageProblem(file);
    if (problem) { error.textContent = problem; return; }
    error.textContent = '';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    image = file;
    previewUrl = URL.createObjectURL(file);
    preview.replaceChildren(h('img', { src: previewUrl, alt: 'Screenshot preview' }),
      h('div', { class: 'small' }, h('div', {}, file.name || 'Pasted image'), h('div', { class: 'muted' }, kb(file.size))),
      h('button', { type: 'button', class: 'small', onclick: clearImage }, 'Remove'));
    preview.classList.remove('hidden');
    dropText.classList.add('hidden'); chooseBtn.classList.add('hidden');
  };
  const clearImage = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    image = null; previewUrl = '';
    preview.classList.add('hidden'); preview.replaceChildren();
    dropText.classList.remove('hidden'); chooseBtn.classList.remove('hidden');
    fileInput.value = '';
  };
  fileInput.addEventListener('change', () => fileInput.files[0] && setImage(fileInput.files[0]));
  if (canAttach) {
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('fb-drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('fb-drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('fb-drag'); if (e.dataTransfer.files[0]) setImage(e.dataTransfer.files[0]); });
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  }

  const inboxBtn = h('button', { type: 'button', class: 'fb-inbox hidden' }, svg(ICON_INBOX), h('span', {}, 'Inbox'));
  const submit = h('button', { type: 'submit', class: 'primary' }, svg(ICON_SEND), h('span', {}, 'Submit feedback'));
  const dialog = h('dialog', { class: 'fb-dialog', 'aria-labelledby': 'fb-title' }, h('form', { method: 'dialog', novalidate: true },
    h('div', { class: 'fb-head' },
      h('span', { class: 'fb-icon' }, svg(ICON_CHAT)),
      h('div', { class: 'fb-title' }, h('h2', { id: 'fb-title' }, 'Send feedback'),
        h('p', { class: 'small muted' }, 'Share a bug, rough edge, or feature idea. Everything is saved in one place to work on later.')),
      inboxBtn),
    h('div', { class: 'fb-grid' },
      h('div', { class: 'fb-field' }, h('span', { class: 'fb-label' }, 'Type'), types),
      h('label', { class: 'fb-field' }, h('span', { class: 'fb-label' }, 'Area'), area)),
    h('label', { class: 'fb-field' }, h('span', { class: 'fb-label' }, 'Summary'), summary),
    h('label', { class: 'fb-field' }, h('span', { class: 'fb-label' }, 'Details'),
      h('span', { class: 'small muted' }, 'Optional — what happened, what you expected, or steps to reproduce.'), details),
    h('div', { class: 'fb-field' }, h('span', {}, h('span', { class: 'fb-label' }, 'Screenshot or image'),
      h('span', { class: 'small muted' }, ' Optional — choose a file, drop it here, or paste with Ctrl/⌘+V.')), drop, fileInput),
    h('label', { class: 'fb-check' }, include, h('span', {}, h('span', { class: 'fb-label' }, 'Include current screen details'),
      contextLine)),
    error,
    h('div', { class: 'btns' }, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), submit)));

  const sync = () => { submit.disabled = !summary.value.trim(); };
  summary.addEventListener('input', sync);
  sync();

  // paste an image anywhere in the form (text still pastes normally)
  dialog.addEventListener('paste', (e) => {
    if (!canAttach) return;
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); setImage(file); }
  });

  // the Inbox count: the teacher's open feedback, or the student's own
  const role = roleNow();
  if (role === 'teacher' || role === 'student') {
    api(role === 'teacher' ? '/api/admin/feedback' : '/api/student/feedback', { role }).then((data) => {
      inboxBtn.querySelector('span').textContent = `Inbox (${data.open || 0})`;
      inboxBtn.classList.remove('hidden');
      inboxBtn.onclick = () => {
        if (role === 'teacher') { dialog.close(); if (onInbox) onInbox(); } else studentInbox(data.items || []);
      };
    }).catch(() => {});
  }

  dialog.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!summary.value.trim()) { error.textContent = 'Write a short summary first.'; summary.focus(); return; }
    submit.disabled = true;
    submit.querySelector('span').textContent = 'Sending…';
    error.textContent = '';
    try {
      const key = image ? await uploadImage(image) : null;
      const body = feedbackBody({
        page, type: dialog.querySelector('input[name="type"]:checked').value, area: area.value, summary: summary.value, details: details.value,
        includeContext: include.checked, context: { ...context, screen: `${page}#${area.value}` }, image: key,
      });
      if (session('student')) await api('/api/student/feedback', { method: 'POST', role: 'student', body });
      else await api('/api/feedback', { method: 'POST', role, body });
      dialog.close();
      toast('Feedback sent. Thank you!');
    } catch (err) {
      error.textContent = err.message;
      submit.querySelector('span').textContent = 'Submit feedback';
      sync();
    }
  });
  dialog.addEventListener('close', () => { if (previewUrl) URL.revokeObjectURL(previewUrl); dialog.remove(); });
  document.body.append(dialog);
  dialog.showModal();
  summary.focus();
  return dialog;
}
