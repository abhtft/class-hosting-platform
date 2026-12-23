import { describe, expect, it } from 'vitest';
import { checkOwn, diffEnv, formatEnv, parseEnv, topLevelKeys } from './env-json';

const platform = ['OPENAI_API_KEY', 'CLASS_AUTH_HOST'];
const whys = (text: string) => { const r = parseEnv(text, platform); return r.ok ? [] : r.problems.map((p) => p.name); };

describe('the keys editor JSON', () => {
  it('formats keys A to Z with a two-space indent', () => {
    expect(formatEnv({ ZED: '1', API_URL: 'https://x' })).toBe('{\n  "API_URL": "https://x",\n  "ZED": "1"\n}\n');
    expect(formatEnv({})).toBe('{}\n');
  });
  it('reads a flat object of text values', () => {
    expect(parseEnv('{"API_URL": "https://x", "EMPTY": ""}', platform)).toEqual({ ok: true, value: { API_URL: 'https://x', EMPTY: '' } });
    expect(parseEnv('{}', platform)).toEqual({ ok: true, value: {} });
  });
  it('refuses what is not JSON or not one object', () => {
    for (const bad of ['{"A": "x",}', 'KEY=value', '[]', '"text"', 'null', '5']) expect(parseEnv(bad, platform).ok).toBe(false);
  });
  it('refuses values that are not text', () => {
    expect(whys('{"COUNT": 5, "FLAG": true, "NOTHING": null, "LIST": ["a"], "NESTED": {"a": "b"}}')).toEqual(['COUNT', 'FLAG', 'NOTHING', 'LIST', 'NESTED']);
  });
  it('refuses platform keys, even pasted', () => {
    expect(whys('{"MINE": "x", "OPENAI_API_KEY": "y"}')).toEqual(['OPENAI_API_KEY']);
  });
  it('refuses bad names and long values', () => {
    expect(whys(`{"N": "x", "1BAD": "x", "a-b": "x", "HAS SPACE": "x", "AWS_X": "x", "LAMBDA_X": "x", "_X": "x", "TZ": "x", "BIG": "${'x'.repeat(1025)}"}`))
      .toEqual(['N', '1BAD', 'a-b', 'HAS SPACE', 'AWS_X', 'LAMBDA_X', '_X', 'TZ', 'BIG']);
  });
  it('reports a key written twice', () => {
    expect(whys('{"A1": "x", "B1": {"A1": "nested"}, "A1": "y"}')).toEqual(['A1', 'B1']);
    expect(topLevelKeys('{"A1": "x, \\"q\\"", "B1": ["c", "d"], "C1": "}"}')).toEqual(['A1', 'B1', 'C1']);
  });
  it('checks form rows the same way', () => {
    expect(checkOwn({ GOOD: 'x', CLASS_AUTH_HOST: 'y' }, platform).map((p) => p.name)).toEqual(['CLASS_AUTH_HOST']);
  });
  it('lists what a save adds, changes and removes', () => {
    expect(diffEnv({ A1: '1', B1: '2', C1: '3' }, { A1: '1', B1: 'two', D1: '4' })).toEqual({ added: ['D1'], changed: ['B1'], removed: ['C1'] });
  });
});
