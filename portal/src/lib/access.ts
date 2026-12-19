// Requests from people signed in with Google (lambda/access.py): the features asked for, in words, and "Approve with changes" without
// JSON: one choice per feature (platform default, on, off) and a box for each value asked for inside it. Mirrors web/google_admin.js.
import type { AskAnswer, AskField } from './ask';

export type FeatureBlock = Record<string, string | number | boolean>;
export type AskedFeatures = Record<string, FeatureBlock>;
export type FeatureWords = { labels: Record<string, string>; choices: [string, string][]; none: string; on: string; off: string; valueLabel: (label: string, key: string) => string };
const NUMBER = /^-?\d+(\.\d+)?$/;

export function featuresText(features: AskedFeatures | undefined, w: FeatureWords) {
  const names = Object.entries(features ?? {}).map(([name, block]) => {
    const parts = Object.entries(block).map(([k, v]) => (typeof v === 'boolean' ? (v ? w.on : w.off) : `${k.replace(/_/g, ' ')} ${v}`));
    return `${w.labels[name] ?? name}: ${parts.join(', ')}`;
  });
  return names.length ? names.join(' · ') : w.none;
}

export function featureFields(asked: AskedFeatures, w: FeatureWords): AskField[] {
  const fields: AskField[] = [];
  for (const [name, label] of Object.entries(w.labels)) {
    const block = asked[name];
    fields.push({ name: `f_${name}`, label, options: w.choices, value: !block ? 'default' : block.enabled === false ? 'off' : 'on' });
    for (const [key, v] of Object.entries(block ?? {})) {
      if (key === 'enabled' || typeof v === 'boolean') continue;
      fields.push({ name: `v_${name}_${key}`, label: w.valueLabel(label, key.replace(/_/g, ' ')), type: typeof v === 'number' ? 'number' : 'text', value: v, maxLength: 60, ...(typeof v === 'number' ? { step: 'any' } : {}) });
    }
  }
  return fields;
}

/** "on" keeps the asked values (as edited), "off" sends enabled false, the platform default sends nothing. */
export function featuresFromAnswer(answer: AskAnswer, asked: AskedFeatures, names: string[]) {
  const out: AskedFeatures = {};
  for (const name of names) {
    const choice = answer[`f_${name}`];
    if (choice === 'off') out[name] = { enabled: false };
    if (choice !== 'on') continue;
    const block: FeatureBlock = { ...(asked[name] ?? {}), enabled: true };
    for (const key of Object.keys(block)) {
      const typed = answer[`v_${name}_${key}`];
      if (typed === undefined) continue;
      const text = String(typed).trim();
      block[key] = typeof block[key] === 'number' && NUMBER.test(text) ? Number(text) : text;
    }
    out[name] = block;
  }
  return out;
}
