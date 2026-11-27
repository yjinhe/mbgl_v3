let apiBase = 'https://tangji.aiteam.pw';

const TOKEN_KEY = 'tangji_app_token';
const AUTO_LOGIN_KEY = 'tangji_auto_login';
let tokenLoaded = false;
let tokenCache = '';
let autoLoginLoaded = false;
let autoLoginCache = false;
let silentReloginPromise = null;

function setApiBase(base) {
  apiBase = String(base || '').replace(/\/$/, '');
}

function getToken() {
  if (!tokenLoaded) {
    tokenCache = (typeof wx.getStorageSync === 'function' ? wx.getStorageSync(TOKEN_KEY) : '') || '';
    tokenLoaded = true;
  }
  return tokenCache;
}

function isAutoLoginEnabled() {
  if (!autoLoginLoaded) {
    const stored = typeof wx.getStorageSync === 'function' ? wx.getStorageSync(AUTO_LOGIN_KEY) : '';
    if (stored === '1') autoLoginCache = true;
    else if (stored === '0') autoLoginCache = false;
    else autoLoginCache = Boolean(getToken());
    autoLoginLoaded = true;
  }
  return autoLoginCache;
}

function setAutoLogin(enabled) {
  const next = Boolean(enabled);
  autoLoginCache = next;
  autoLoginLoaded = true;
  if (typeof wx.setStorageSync === 'function') {
    wx.setStorageSync(AUTO_LOGIN_KEY, next ? '1' : '0');
  }
}

function hasSavedConsent() {
  try {
    const privacy = require('./privacy');
    return typeof privacy.hasConsent === 'function' && Boolean(privacy.hasConsent());
  } catch (error) {
    return false;
  }
}

function canSilentRelogin() {
  return Boolean(
    typeof wx.login === 'function'
      && isAutoLoginEnabled()
      && hasSavedConsent()
  );
}

function setToken(token, options = {}) {
  const nextToken = token || '';
  const previousToken = getToken();
  if (nextToken) {
    if (typeof wx.setStorageSync === 'function') wx.setStorageSync(TOKEN_KEY, nextToken);
  } else if (typeof wx.removeStorageSync === 'function') {
    wx.removeStorageSync(TOKEN_KEY);
  }
  tokenCache = nextToken;
  tokenLoaded = true;
  if (nextToken !== previousToken && !options.preserveLocal) {
    const cache = require('./data-cache');
    const draft = require('./record-draft');
    if (typeof cache.resetSessionData === 'function') cache.resetSessionData();
    if (typeof draft.clearRecordDrafts === 'function') draft.clearRecordDrafts();
    if (previousToken && typeof wx.removeStorageSync === 'function') wx.removeStorageSync('tangji_pending_record');
  }
}

function isAuthPath(path) {
  return String(path || '').startsWith('/api/app/auth/');
}

function rawRequest(path, options = {}, token = getToken()) {
  const method = String(options.method || 'GET').toUpperCase();
  const hasData = Object.prototype.hasOwnProperty.call(options, 'data')
    && options.data !== undefined;
  const data = !hasData && method !== 'GET' && method !== 'HEAD'
    ? {}
    : options.data;
  const header = Object.assign({ 'content-type': 'application/json' }, options.header || {});
  if (token) header.Authorization = `Bearer ${token}`;

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${apiBase}${path}`,
      method,
      // wx.request sends application/json by default. Fastify rejects an empty
      // JSON body on mutation requests before the route handler runs, so send
      // an explicit empty object for DELETE/POST requests without a payload.
      data,
      header,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data || null);
          return;
        }
        const message = res.data && res.data.error && res.data.error.message
          ? res.data.error.message
          : `请求失败 ${res.statusCode}`;
        const error = new Error(message);
        error.statusCode = res.statusCode;
        error.code = res.data && res.data.error && res.data.error.code
          ? res.data.error.code
          : 'HTTP_ERROR';
        reject(error);
      },
      fail(err) {
        const error = new Error((err && err.errMsg) || '网络异常');
        error.code = 'NETWORK_ERROR';
        reject(error);
      }
    });
  });
}

function loginWithWechat(options = {}) {
  return new Promise((resolve, reject) => {
    wx.login({
      success: async (loginRes) => {
        try {
          if (!loginRes.code) {
            throw new Error(loginRes.errMsg || 'wx.login 未返回 code');
          }
          const code = loginRes.code;
          const data = await rawRequest('/api/app/auth/wechat', {
            method: 'POST',
            data: { code }
          }, '');
          setToken(data.token, { preserveLocal: Boolean(options.preserveLocal) });
          setAutoLogin(true);
          resolve(data);
        } catch (error) {
          if (error && (error.code === 'ACCOUNT_DEACTIVATED' || error.statusCode === 403)) {
            setAutoLogin(false);
          }
          reject(error);
        }
      },
      fail() {
        reject(new Error('微信登录失败'));
      }
    });
  });
}

function silentRelogin(expiredToken = '') {
  if (!canSilentRelogin()) return Promise.resolve(null);
  const current = getToken();
  if (expiredToken && current && current !== expiredToken) {
    return Promise.resolve({ token: current });
  }
  if (silentReloginPromise) return silentReloginPromise;
  silentReloginPromise = loginWithWechat({ preserveLocal: true })
    .catch((error) => {
      if (error && (error.code === 'ACCOUNT_DEACTIVATED' || error.statusCode === 403)) {
        setAutoLogin(false);
      }
      return null;
    })
    .finally(() => {
      silentReloginPromise = null;
    });
  return silentReloginPromise;
}

async function request(path, options = {}) {
  const initialToken = getToken();
  try {
    return await rawRequest(path, options, initialToken);
  } catch (error) {
    const canRetry = Boolean(
      error
        && error.statusCode === 401
        && initialToken
        && !options._retried
        && !isAuthPath(path)
        && canSilentRelogin()
    );
    if (!canRetry) throw error;
    const renewed = await silentRelogin(initialToken);
    if (!renewed || !renewed.token) throw error;
    return rawRequest(path, Object.assign({}, options, { _retried: true }), renewed.token);
  }
}

function rawDownload(path, token = getToken()) {
  const header = {};
  if (token) header.Authorization = `Bearer ${token}`;

  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: `${apiBase}${path}`,
      header,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.tempFilePath) {
          resolve(res);
          return;
        }
        const error = new Error(`导出失败 ${res.statusCode || ''}`.trim());
        error.statusCode = res.statusCode;
        reject(error);
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || '导出失败，请检查网络后重试'));
      }
    });
  });
}

async function download(path) {
  const initialToken = getToken();
  try {
    return await rawDownload(path, initialToken);
  } catch (error) {
    if (error && error.statusCode === 401 && initialToken && canSilentRelogin()) {
      const renewed = await silentRelogin(initialToken);
      if (renewed && renewed.token) return rawDownload(path, renewed.token);
    }
    throw error;
  }
}

function clearLogin() {
  setAutoLogin(false);
  setToken('');
}

module.exports = {
  canSilentRelogin,
  clearLogin,
  download,
  getToken,
  isAutoLoginEnabled,
  loginWithWechat,
  request,
  setApiBase,
  setAutoLogin,
  setToken,
  silentRelogin
};
