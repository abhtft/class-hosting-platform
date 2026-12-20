// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishGoogle, forgetReturn, googleReturn, GoogleReturnError } from './google';

const save = (state: string, purpose = 'admin') => sessionStorage.setItem('google-pkce', JSON.stringify({ verifier: 'ver', state, purpose }));

describe('Google return in the new portal', () => {
  afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

  it('reads the return and takes the code out of the address', () => {
    history.replaceState(null, '', '/app/index.html?code=c1&state=s1&keep=1#/signin');
    expect(googleReturn()).toEqual({ code: 'c1', state: 's1', error: '' });
    forgetReturn();
    expect(location.search).toBe('?keep=1');
    expect(location.hash).toBe('#/signin');
    expect(googleReturn('?keep=1')).toBeNull();
  });

  it('finishes an admin sign-in once, against the admin route', async () => {
    save('s1');
    const fetch = vi.fn(async () => new Response(JSON.stringify({ session: 'jwt' }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await expect(finishGoogle('?code=c1&state=s1')).resolves.toEqual({ purpose: 'admin', session: 'jwt' });
    expect(fetch).toHaveBeenCalledWith('/api/teacher/google/login', expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: 'c1', verifier: 'ver' }) }));
    expect(sessionStorage.getItem('google-pkce')).toBeNull();
  });

  it('refuses a cancelled, a stale or a refused return', async () => {
    save('s1');
    await expect(finishGoogle('?error=access_denied&state=s1')).rejects.toMatchObject({ kind: 'cancelled' });
    save('s1');
    await expect(finishGoogle('?code=c1&state=other')).rejects.toMatchObject({ kind: 'expired' });
    await expect(finishGoogle('?code=c1&state=s1')).rejects.toBeInstanceOf(GoogleReturnError); // nothing saved any more
    save('s1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Not an admin' }), { status: 403 })));
    await expect(finishGoogle('?code=c1&state=s1')).rejects.toMatchObject({ kind: 'server', message: 'Not an admin' });
  });
});
