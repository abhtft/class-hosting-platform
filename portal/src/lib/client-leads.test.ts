import { describe, expect, it } from 'vitest';
import { clientQuery, sourceOf, whatsappLink } from './client-leads';

describe('client leads helpers', () => {
  it('builds a query with only the filters that are set', () => {
    expect(clientQuery({})).toBe('');
    expect(clientQuery({ client: 'asha-shop', site: '', status: 'new' })).toBe('?client=asha-shop&status=new');
  });
  it('makes a WhatsApp link from a phone number, or nothing', () => {
    expect(whatsappLink('+919876543210')).toBe('https://wa.me/919876543210');
    expect(whatsappLink('')).toBe('');
  });
  it('names where a lead came from', () => {
    expect(sourceOf({ utm: { utm_source: 'meta' }, ref: 'google.com' })).toBe('meta');
    expect(sourceOf({ ref: 'google.com' })).toBe('google.com');
    expect(sourceOf({})).toBe('direct');
  });
});
