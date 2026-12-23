// Settings, Admins: the activity record in plain words. The server keeps the route that was called ("POST /api/admin/tokens/{id}/extend"); this list
// turns it into what the person did. A route without a line here shows a short general sentence, and the route itself stays in the row's tooltip.
import { S } from './strings';

const A = S.areas.admins.did;
const P = '/api/admin/tokens/{id}';
// method, path (a * is one part of the address), words. The first line that fits wins.
const WORDS: [string, string, string][] = [
  ['POST', '/api/admin/tokens', A.newProject],
  ['POST', `${P}/extend`, A.extend], ['POST', `${P}/offline`, A.offline], ['POST', `${P}/online`, A.online], ['POST', `${P}/revoke`, A.revoke],
  ['POST', `${P}/approve`, A.moreTimeYes], ['POST', `${P}/deny`, A.moreTimeNo],
  ['POST', `${P}/token`, A.showToken], ['POST', `${P}/token/new`, A.newToken], ['POST', `${P}/student-session`, A.userView],
  ['POST', `${P}/store`, A.store], ['POST', `${P}/public-name`, A.publicName], ['POST', `${P}/domain-access`, A.domain],
  ['GET', `${P}/backend/env`, A.viewKeys], ['PUT', `${P}/backend/env/all`, A.changeKeys], ['POST', `${P}/backend`, A.backend],
  ['POST', `${P}/ai`, A.ai], ['POST', `${P}/storage`, A.storage], ['POST', `${P}/storage/clear`, A.clearStorage], ['POST', `${P}/knowledge`, A.books],
  ['POST', `${P}/knowledge/clear`, A.clearBooks], ['POST', `${P}/traces`, A.traces], ['POST', `${P}/traces/clear`, A.clearTraces],
  ['POST', `${P}/leads`, A.leadCard], ['POST', `${P}/site-feedback`, A.feedbackForm], ['POST', `${P}/studio-chat`, A.chat],
  ['POST', `${P}/build-levels`, A.levels], ['POST', '/api/admin/build-levels', A.levels],
  ['POST', `${P}/people`, A.addPeople], ['POST', `${P}/people/remove`, A.removePerson],
  ['POST', `${P}/live`, A.makeLive], ['POST', `${P}/live/save`, A.saveLive], ['POST', `${P}/live/bring-back`, A.bringBack],
  ['POST', `${P}/live/approve`, A.liveYes], ['POST', `${P}/live/decline`, A.liveNo],
  ['POST', `${P}/release-mode`, A.liveRules], ['POST', `${P}/release-approval`, A.liveRules],
  ['POST', `${P}/copy`, A.copy], ['POST', '/api/admin/copies/look', A.lookCopy], ['POST', '/api/admin/copies/bring', A.bringCopy], ['POST', '/api/admin/copies/*/publish', A.bringCopy],
  ['POST', `${P}/playground`, A.playground], ['POST', `${P}/playground/*`, A.playground],
  ['POST', `${P}/limit-requests/*/approve`, A.requestYes], ['POST', `${P}/limit-requests/*/deny`, A.requestNo],
  ['POST', `${P}/resource-requests/*/approve`, A.requestYes], ['POST', `${P}/resource-requests/*/deny`, A.requestNo], ['POST', `${P}/resource-requests/*/ask`, A.requestAsk],
  ['POST', `${P}/resource-requests`, A.extras], ['POST', `${P}/extras/*/*`, A.extras], ['POST', `${P}/extras-cap`, A.extras], ['POST', `${P}/move-to-user`, A.extras],
  ['POST', '/api/admin/extras/*', A.extras],
  ['POST', '/api/admin/access-requests/*/decide', A.access],
  ['POST', '/api/admin/leads/settings', A.notice], ['POST', '/api/admin/leads/forget', A.forget],
  ['POST', '/api/admin/leads/clients', A.client], ['DELETE', '/api/admin/leads/clients/*', A.removeClient],
  ['DELETE', '/api/admin/leads/*', A.deleteLead], ['POST', '/api/admin/leads/*', A.lead], ['PUT', '/api/admin/leads/*', A.lead],
  ['POST', '/api/admin/feedback/*/*', A.feedback], ['POST', '/api/admin/site-feedback/*/done', A.feedback],
  ['POST', '/api/admin/identity', A.google], ['POST', '/api/admin/identity/users/*/disable', A.userOff], ['POST', '/api/admin/identity/users/*/enable', A.userOn], ['POST', '/api/admin/identity/users/*/erase', A.userErase],
  ['POST', '/api/admin/ai-routes', A.aiRoutes], ['PUT', '/api/admin/ai-routes', A.aiRoutes], ['POST', '/api/admin/ai-routes/test', A.aiRoutesTest],
  ['POST', '/api/admin/worker/*', A.worker], ['DELETE', '/api/admin/traces/*/*', A.deleteTrace],
];
const RULES = WORDS.map(([method, path, words]) => ({
  method, words, path: new RegExp(`^${path.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`),
}));

export function activityWords(action: string): string {
  const [method = '', path = ''] = String(action ?? '').split(' ');
  if (!path.startsWith('/api/')) return action;
  const rule = RULES.find((r) => r.method === method && r.path.test(path));
  if (rule) return rule.words;
  if (path.startsWith('/api/admin/knowledge')) return A.library;
  if (path.startsWith('/api/admin/projects')) return A.team;
  return method === 'DELETE' ? A.otherDelete : A.other;
}
