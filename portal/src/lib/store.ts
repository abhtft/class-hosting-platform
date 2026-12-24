// The project tag and its place on the store (lambda/store_list.py, docs/STORE_LIST.md): the project's store block, and the card as the
// fields of one form and back. The server checks everything again.
import type { AskAnswer, AskField } from './ask';
import type { Token } from './teacher-data';

export const TAGS = ['test', 'internal', 'client', 'template'] as const;
export type Tag = (typeof TAGS)[number];
export type Card = {
  name?: string; name_hi?: string; category?: string; line?: string; line_hi?: string; languages?: string[]; features?: string[]; features_hi?: string[];
  kind?: string; own?: boolean; picture?: string; order?: number;
};
export type Store = { tag: Tag; show: boolean; agreed: boolean; card: Card; blocked: string; listed: boolean };
export type CardWords = {
  fields: Record<string, string>; kinds: [string, string][]; owners: [string, string][]; categoryPlaceholder: string; languagesPlaceholder: string; picturePlaceholder: string;
};

/** The project's store block; a platform from before the tag has none, and its projects are plain tests. */
export function storeOf(t: Token): Store {
  const s = (t.store ?? {}) as Partial<Store>;
  return { tag: s.tag ?? 'test', show: Boolean(s.show), agreed: Boolean(s.agreed), card: s.card ?? {}, blocked: s.blocked ?? '', listed: Boolean(s.listed) };
}

/** The form for a card. A template is a website or a bot; only client work can be both, or our own business. */
export function cardFields(tag: Tag, card: Card, w: CardWords): AskField[] {
  const text = (name: string, maxLength: number, more: Partial<AskField> = {}): AskField => ({ name, label: w.fields[name], value: String(card[name as keyof Card] ?? ''), maxLength, ...more });
  const list = (name: 'features' | 'features_hi'): AskField => ({ name, label: w.fields[name], type: 'textarea', value: (card[name] ?? []).join('\n'), maxLength: 1000 });
  const client = tag === 'client';
  return [
    text('name', 80, { required: true }), text('name_hi', 80),
    { name: 'kind', label: w.fields.kind, options: client ? w.kinds : w.kinds.slice(0, 2), value: client || card.kind !== 'website and bot' ? card.kind ?? 'website' : 'website' },
    ...(client ? [{ name: 'own', label: w.fields.own, options: w.owners, value: card.own ? 'yes' : 'no' }] : []),
    text('category', 60, { required: true, placeholder: w.categoryPlaceholder }),
    text('line', 160, { required: true }), text('line_hi', 160),
    list('features'), list('features_hi'),
    { name: 'languages', label: w.fields.languages, value: (card.languages ?? []).join(', '), maxLength: 130, placeholder: w.languagesPlaceholder },
    text('picture', 100, { placeholder: w.picturePlaceholder }),
    { name: 'order', label: w.fields.order, type: 'number', value: card.order ?? 0, min: 0, max: 9999 },
  ];
}

const split = (value: string | undefined, by: RegExp) => (value ?? '').split(by).map((x) => x.trim()).filter(Boolean);

export function cardFrom(a: AskAnswer): Card {
  return {
    name: a.name.trim(), name_hi: (a.name_hi ?? '').trim(), category: a.category.trim(), line: a.line.trim(), line_hi: (a.line_hi ?? '').trim(),
    kind: a.kind, own: a.own === 'yes', languages: split(a.languages, /,/), features: split(a.features, /\n/), features_hi: split(a.features_hi, /\n/),
    picture: (a.picture ?? '').trim(), order: Number(a.order) || 0,
  };
}
