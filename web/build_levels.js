// The "Build level" section of the teacher's project drawer (docs/BUILD_LEVELS.md): the lowest and highest build level this student may choose
// for the AI that builds their app, the class-wide default, and what the kit last reported. Posts to /api/admin/tokens/{id}/build-levels and
// /api/admin/build-levels. The limits guide the student's kit (npm run level, npm run check); they are not a security boundary.
import { ask, h, toast } from './common.js';

const LABEL = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
const name = (id) => LABEL[id] || id || '';
const ago = (at) => (at ? new Date(at * 1000).toLocaleString() : '');

export function buildLevelsSection(t, { live, call, reload }) {
  const b = t.build_levels;
  if (!b) return null;
  const levels = b.levels || Object.keys(LABEL);
  const options = (blank) => [...(blank ? [['', blank]] : []), ...levels.map((id) => [id, name(id)])];
  const post = async (path, body, message) => {
    try { await call(path, { method: 'POST', body }); toast(message); await reload(); } catch (e) { toast(e.message); }
  };
  const editProject = async () => {
    const r = await ask({
      title: `Build levels for ${t.slug}`,
      text: `The lowest and highest level this user can choose. "Same as the platform" follows the platform setting (now ${name(b.class.floor)} to ${name(b.class.ceiling)}).`,
      fields: [
        { name: 'floor', label: 'Lowest level', type: 'select', options: options('Same as the platform'), value: b.own.floor },
        { name: 'ceiling', label: 'Highest level', type: 'select', options: options('Same as the platform'), value: b.own.ceiling },
      ],
      confirm: 'Save',
    });
    if (r) post(`/api/admin/tokens/${t.id}/build-levels`, { floor: r.floor, ceiling: r.ceiling }, 'Build levels saved');
  };
  const editClass = async () => {
    const r = await ask({
      title: 'Build levels for the whole platform',
      text: 'The lowest and highest level any user may choose, unless a project has its own setting. Critical builds take up to about three hours and use the strongest model, so you may want to cap the platform at High.',
      fields: [
        { name: 'floor', label: 'Lowest level', type: 'select', options: options(), value: b.class.floor },
        { name: 'ceiling', label: 'Highest level', type: 'select', options: options(), value: b.class.ceiling },
      ],
      confirm: 'Save for the platform',
    });
    if (r) post('/api/admin/build-levels', { floor: r.floor, ceiling: r.ceiling }, 'Platform build levels saved');
  };
  const rep = b.report;
  const btn = (label, fn) => h('button', { class: 'small', onclick: fn }, label);
  return h('section', { class: 'feature on' },
    h('h3', {}, 'Build level'),
    h('div', { class: 'small muted' }, 'How much care the AI gives this user\'s app. The user chooses a level; you set how low and how high they may go.'),
    h('dl', { class: 'facts' },
      h('dt', {}, 'May choose'), h('dd', {}, `${name(b.floor)} to ${name(b.ceiling)}${b.own.floor || b.own.ceiling ? ' (set for this project)' : ' (platform setting)'}`),
      h('dt', {}, 'Last deploy'),
      h('dd', {}, rep
        ? `${name(rep.level)}${rep.editor ? ` in ${rep.editor}` : ''}, ${rep.minutes} min, ${rep.questions} question${rep.questions === 1 ? '' : 's'}${rep.verified ? ', checks passed' : ', not verified'}${rep.gate_errors ? `, ${rep.gate_errors} gap(s)` : ''} (${ago(rep.at)})`
        : 'No level recorded yet')),
    live ? h('div', { class: 'btns' }, btn('Set this user\'s levels…', editProject), btn('Platform levels…', editClass)) : null);
}
