import { describe, expect, it } from 'vitest';
import { bytes, day, num, pct, usd } from './format';

describe('Indian formats', () => {
  it('groups numbers the Indian way', () => {
    expect(num(123456)).toBe('1,23,456');
    expect(num('x')).toBe('0');
  });
  it('writes dates as day month year', () => {
    expect(day(Date.UTC(2026, 11, 16, 6) / 1000)).toMatch(/16 Dec 2026/);
    expect(day(0)).toBe('');
  });
  it('keeps small AI amounts readable', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(12.5)).toBe('$12.50');
    expect(usd(0.0123)).toBe('$0.0123');
  });
  it('percent and bytes', () => {
    expect(pct(1, 4)).toBe('25%');
    expect(pct(1, 0)).toBe('0%');
    expect(bytes(2048)).toBe('2.0 KB');
  });
});
