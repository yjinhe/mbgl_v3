import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

const root = path.resolve(__dirname, '..');

function loadApi(overrides: Record<string, any> = {}) {
  const source = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
  const cjsModule: { exports: Record<string, any> } = { exports: {} };
  const execute = new Function('require', 'module', 'exports', source);
  execute((id: string) => overrides[id] || {}, cjsModule, cjsModule.exports);
  return cjsModule.exports;
}

function installWxRequest(statusCode = 204, responseData: unknown = null) {
  const storage = new Map<string, any>();
  const request = vi.fn((options: Record<string, any>) => {
    options.success({ statusCode, data: responseData });
  });
  (globalThis as any).wx = {
    getStorageSync: vi.fn((key: string) => storage.get(key) ?? ''),
    setStorageSync: vi.fn((key: string, val: any) => storage.set(key, val)),
    removeStorageSync: vi.fn((key: string) => storage.delete(key)),
    request
  };
  return { request, storage };
}

describe('wechat api request payloads and silent renewal', () => {
  afterEach(() => {
    delete (globalThis as any).wx;
  });

  test('sends an explicit JSON object for a bodyless DELETE request', async () => {
    const { request: wxRequest } = installWxRequest();
    const api = loadApi();

    await api.request('/api/app/records/glucose/record-id', { method: 'DELETE' });

    expect(wxRequest).toHaveBeenCalledWith(expect.objectContaining({
      method: 'DELETE',
      data: {},
      header: expect.objectContaining({ 'content-type': 'application/json' })
    }));
  });

  test('also protects bodyless POST actions such as restoring a record', async () => {
    const { request: wxRequest } = installWxRequest(200, { record: { id: 'record-id' } });
    const api = loadApi();

    await api.request('/api/app/records/glucose/record-id/restore', { method: 'POST' });

    expect(wxRequest).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      data: {}
    }));
  });

  test('keeps GET requests bodyless and preserves supplied mutation data', async () => {
    const { request: wxRequest } = installWxRequest(200, {});
    const api = loadApi();

    await api.request('/api/app/overview');
    await api.request('/api/app/records/glucose', {
      method: 'POST',
      data: { value: 6.8 }
    });

    expect(wxRequest.mock.calls[0][0]).toMatchObject({ method: 'GET', data: undefined });
    expect(wxRequest.mock.calls[1][0]).toMatchObject({
      method: 'POST',
      data: { value: 6.8 }
    });
  });

  test('silently renews an expired mini-program token once for a consented user and retries the failed request', async () => {
    const storage = new Map<string, any>([
      ['tangji_app_token', 'expired-token'],
      ['tangji_auto_login', '1']
    ]);
    const resetSessionData = vi.fn();
    const clearRecordDrafts = vi.fn();
    const wxLogin = vi.fn((options: any) => options.success({ code: 'fresh-code' }));
    const wxRequest = vi.fn((options: Record<string, any>) => {
      if (options.url.endsWith('/api/app/auth/wechat')) {
        options.success({ statusCode: 200, data: { token: 'renewed-token' } });
        return;
      }
      if (options.header.Authorization === 'Bearer expired-token') {
        options.success({ statusCode: 401, data: { error: { code: 'UNAUTHORIZED', message: 'UNAUTHORIZED' } } });
        return;
      }
      options.success({ statusCode: 200, data: { streak: 14 } });
    });
    (globalThis as any).wx = {
      getStorageSync: vi.fn((key: string) => storage.get(key) ?? ''),
      setStorageSync: vi.fn((key: string, val: any) => storage.set(key, val)),
      removeStorageSync: vi.fn((key: string) => storage.delete(key)),
      login: wxLogin,
      request: wxRequest
    };

    const api = loadApi({
      './privacy': { hasConsent: () => true },
      './data-cache': { resetSessionData },
      './record-draft': { clearRecordDrafts }
    });

    const [first, second] = await Promise.all([
      api.request('/api/app/overview'),
      api.request('/api/app/me')
    ]);

    expect(first).toEqual({ streak: 14 });
    expect(second).toEqual({ streak: 14 });
    expect(wxLogin).toHaveBeenCalledTimes(1);
    expect(api.getToken()).toBe('renewed-token');
    expect(resetSessionData).not.toHaveBeenCalled();
    expect(clearRecordDrafts).not.toHaveBeenCalled();
  });

  test('never triggers silent wx.login after explicit logout or without privacy consent', async () => {
    const storage = new Map<string, any>([['tangji_app_token', 'expired-token']]);
    const wxLogin = vi.fn();
    const wxRequest = vi.fn((options: Record<string, any>) => {
      options.success({ statusCode: 401, data: { error: { code: 'UNAUTHORIZED', message: 'UNAUTHORIZED' } } });
    });
    (globalThis as any).wx = {
      getStorageSync: vi.fn((key: string) => storage.get(key) ?? ''),
      setStorageSync: vi.fn((key: string, val: any) => storage.set(key, val)),
      removeStorageSync: vi.fn((key: string) => storage.delete(key)),
      login: wxLogin,
      request: wxRequest
    };

    const apiNoConsent = loadApi({ './privacy': { hasConsent: () => false } });
    await expect(apiNoConsent.request('/api/app/overview')).rejects.toThrow('UNAUTHORIZED');
    expect(wxLogin).not.toHaveBeenCalled();

    const apiLoggedOut = loadApi({ './privacy': { hasConsent: () => true } });
    apiLoggedOut.clearLogin();
    expect(apiLoggedOut.isAutoLoginEnabled()).toBe(false);
    expect(apiLoggedOut.canSilentRelogin()).toBe(false);
  });
});
