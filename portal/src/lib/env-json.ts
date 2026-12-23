// The keys editor (F-env-json): a website's own backend keys as a flat JSON object {"KEY": "value"}.
// The server (lambda/backends.py check_own_env) checks again and is the authority; these checks only give quick feedback in the box.

export type Own = Record<string, string>;
export type Split = { ready: boolean; platform: string[]; own: Own };
export type Problem = { name: string; why: string };
export type Parsed = { ok: true; value: Own } | { ok: false; problems: Problem[] };

export const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{1,63}$/;
export const MAX_VALUE = 1024;
const RESERVED = ['AWS_', 'LAMBDA_', '_'];

/** The keys sorted A to Z, two-space indent, one trailing newline; {} when there are none. */
export function formatEnv(own: Own): string {
  const sorted: Own = {};
  for (const k of Object.keys(own).sort()) sorted[k] = own[k];
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function nameProblem(name: string, platform: string[]): string | null {
  if (platform.includes(name)) return "is a platform key, so it can't be set here";
  if (!NAME_RE.test(name) || RESERVED.some((p) => name.startsWith(p)) || name === 'TZ')
    return 'is not a valid name: use 2 to 64 letters, digits and underscores, starting with a letter (not AWS_*, LAMBDA_* or TZ)';
  return null;
}

/** Problems with a set of keys (the form's rows or a parsed box), in the server's words. */
export function checkOwn(own: Record<string, unknown>, platform: string[]): Problem[] {
  const problems: Problem[] = [];
  for (const [name, value] of Object.entries(own)) {
    const bad = nameProblem(name, platform);
    if (bad) problems.push({ name, why: bad });
    else if (typeof value !== 'string') problems.push({ name, why: 'must be text: put the value in quotes' });
    else if (value.length > MAX_VALUE) problems.push({ name, why: `is longer than ${MAX_VALUE} characters` });
  }
  return problems;
}

/** The top-level keys in the order written, so a key written twice can be reported (JSON.parse keeps the last silently). */
export function topLevelKeys(text: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      let raw = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') { raw += text[j] + (text[j + 1] ?? ''); j += 2; } else { raw += text[j]; j++; }
      }
      if (depth === 1 && expectKey) {
        try { keys.push(JSON.parse(`"${raw}"`)); } catch { keys.push(raw); }
        expectKey = false;
      }
      i = j;
    } else if (c === '{' || c === '[') { depth++; if (depth === 1 && c === '{') expectKey = true; }
    else if (c === '}' || c === ']') depth--;
    else if (c === ',' && depth === 1) expectKey = true;
  }
  return keys;
}

/** Parse the JSON box: a flat object of text values, no platform key, no key written twice. */
export function parseEnv(text: string, platform: string[]): Parsed {
  let data: unknown;
  try { data = JSON.parse(text); } catch (e) {
    return { ok: false, problems: [{ name: '', why: `This is not valid JSON: ${(e as Error).message}` }] };
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data))
    return { ok: false, problems: [{ name: '', why: 'The keys must be one JSON object, like {"KEY": "value"}.' }] };
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const k of topLevelKeys(text)) (seen.has(k) ? twice : seen).add(k);
  const problems: Problem[] = [...twice].map((name) => ({ name, why: 'is written more than once' }));
  problems.push(...checkOwn(data as Record<string, unknown>, platform));
  return problems.length ? { ok: false, problems } : { ok: true, value: data as Own };
}

export function diffEnv(before: Own, after: Own) {
  const added = Object.keys(after).filter((k) => !(k in before)).sort();
  const removed = Object.keys(before).filter((k) => !(k in after)).sort();
  const changed = Object.keys(after).filter((k) => k in before && before[k] !== after[k]).sort();
  return { added, changed, removed };
}

export const problemText = (p: Problem) => (p.name ? `${p.name} ${p.why}` : p.why);
