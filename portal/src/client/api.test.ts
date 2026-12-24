import { describe, expect, it } from 'vitest';
import { apiBase } from './api';

describe('the client app calls the platform and nothing else', () => {
  it('uses its own address, or deploy.<domain> from leads.<domain>', () => {
    expect(apiBase('clients.example.com')).toBe('https://deploy.example.com');
    expect(apiBase('leads.example.com')).toBe('https://deploy.example.com');
    expect(apiBase('leads.dev.example.com')).toBe('https://deploy.dev.example.com');
    expect(apiBase('deploy.example.com')).toBe('');
    expect(apiBase('evil.example.com')).toBe('');
    expect(apiBase('leads.example.com/x')).toBe('');
  });
});
