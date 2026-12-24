import { describe, expect, it } from 'vitest';
import type { AskAnswer } from './ask';
import { cardFields, cardFrom, storeOf, type Card } from './store';
import { S } from './strings';

const token = { id: 'x', slug: 'flats', status: 'active' };
const answers = (tag: 'template' | 'client', card: Card): AskAnswer => Object.fromEntries(cardFields(tag, card, S.details.store).map((f) => [f.name, String(f.value ?? '')]));

describe('store card', () => {
  it('is a hidden test on a project without a store block', () => {
    expect(storeOf(token)).toEqual({ tag: 'test', show: false, agreed: false, card: {}, blocked: '', listed: false });
  });
  it('comes back from the form as it went in', () => {
    const card: Card = { name: 'Property site', name_hi: 'साइट', category: 'Real estate', line: 'List flats', line_hi: '', kind: 'website', own: false, languages: ['English', 'Hindi'], features: ['Search', 'Shortlist'], features_hi: [], picture: 'a.svg', order: 3 };
    expect(cardFrom(answers('template', card))).toEqual(card);
    expect(cardFrom(answers('client', { ...card, own: true, kind: 'website and bot' }))).toMatchObject({ own: true, kind: 'website and bot' });
  });
  it('drops empty lines and never offers "both" for a template', () => {
    expect(cardFrom({ name: ' A ', category: 'Shop', line: 'x', kind: 'bot', features: 'One\n\n Two \n', languages: 'English,, Hindi ', order: '' })).toMatchObject({ name: 'A', features: ['One', 'Two'], languages: ['English', 'Hindi'], order: 0, own: false });
    const kind = cardFields('template', { kind: 'website and bot' }, S.details.store).find((f) => f.name === 'kind');
    expect([kind?.options?.length, kind?.value]).toEqual([2, 'website']);
  });
});
