import { describe, expect, it } from 'vitest';
import { featureFields, featuresFromAnswer, featuresText } from './access';

const W = { labels: { backend: 'Backend', ai: 'AI', storage: 'Storage' }, choices: [['default', 'Default'], ['on', 'On'], ['off', 'Off']] as [string, string][],
  none: 'no extra features', on: 'on', off: 'off', valueLabel: (l: string, k: string) => `${l}: ${k}` };

describe('access requests', () => {
  it('says the asked features in words', () => {
    expect(featuresText({ ai: { enabled: true, limit_usd: 2 } }, W)).toBe('AI: on, limit usd 2');
    expect(featuresText({}, W)).toBe('no extra features');
  });
  it('makes a choice per feature and a box per asked value', () => {
    const f = featureFields({ ai: { enabled: true, limit_usd: 2 }, storage: { enabled: false } }, W);
    expect(f.map((x) => [x.name, x.value])).toEqual([['f_backend', 'default'], ['f_ai', 'on'], ['v_ai_limit_usd', 2], ['f_storage', 'off']]);
  });
  it('turns the answer back into features', () => {
    const asked = { ai: { enabled: true, limit_usd: 2 } };
    expect(featuresFromAnswer({ f_backend: 'on', f_ai: 'on', v_ai_limit_usd: '3', f_storage: 'off' }, asked, Object.keys(W.labels)))
      .toEqual({ backend: { enabled: true }, ai: { enabled: true, limit_usd: 3 }, storage: { enabled: false } });
    expect(featuresFromAnswer({ f_ai: 'default' }, asked, ['ai'])).toEqual({});
  });
});
