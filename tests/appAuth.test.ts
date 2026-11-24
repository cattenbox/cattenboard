import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SIGNED_OUT_APP_AUTH, useAppAuth } from '../src/lib/appAuth';

function AuthProbe() {
  const auth = useAppAuth();
  return createElement('output', null, `${auth === SIGNED_OUT_APP_AUTH}:${String(auth.isSignedIn)}:${String(auth.orgId)}`);
}

describe('app auth', () => {
  test('the signed-out value has no user, no organization and never a token', async () => {
    expect(SIGNED_OUT_APP_AUTH.isSignedIn).toBe(false);
    expect(SIGNED_OUT_APP_AUTH.orgId).toBeNull();
    expect(await SIGNED_OUT_APP_AUTH.getToken()).toBeNull();
    expect(await SIGNED_OUT_APP_AUTH.getToken({ organizationId: 'org_1', skipCache: true })).toBeNull();
  });

  test('without a provider, components read the signed-out value instead of throwing', () => {
    expect(renderToStaticMarkup(createElement(AuthProbe))).toBe('<output>true:false:null</output>');
  });
});
