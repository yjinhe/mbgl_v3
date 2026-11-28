const { getToken, setApiBase } = require('./utils/api');

function safeWxCall(fn, fallback) {
  try {
    return fn();
  } catch (error) {
    return fallback;
  }
}

App({
  globalData: {
    apiBase: 'https://tangji.aiteam.pw',
    me: null,
    navStyle: ''
  },

  onLaunch() {
    setApiBase(this.globalData.apiBase);
    this.globalData.token = getToken();
    this.globalData.navStyle = this.computeNavStyle();
  },

  refreshNavStyle() {
    const next = this.computeNavStyle();
    this.globalData.navStyle = next;
    return next;
  },

  syncNavStyle(page) {
    const next = this.refreshNavStyle();
    if (page && typeof page.setData === 'function' && next && (!page.data || page.data.navStyle !== next)) {
      page.setData({ navStyle: next });
    }
    return next;
  },

  computeNavStyle() {
    const windowInfo = safeWxCall(() => wx.getWindowInfo && wx.getWindowInfo(), null) || {};
    const system = safeWxCall(() => wx.getSystemInfoSync(), {}) || {};
    const capsule = safeWxCall(() => wx.getMenuButtonBoundingClientRect && wx.getMenuButtonBoundingClientRect(), null);
    const statusBarHeight = Math.max(windowInfo.statusBarHeight || 0, system.statusBarHeight || 0, 24);
    const windowWidth = windowInfo.windowWidth || system.windowWidth || system.screenWidth || 375;
    const validCapsule = capsule && capsule.height >= 24 && capsule.top >= statusBarHeight - 2;
    const buttonHeight = validCapsule ? capsule.height : 32;
    const buttonTop = validCapsule ? Math.max(capsule.top, statusBarHeight + 4) : statusBarHeight + 6;
    const navGap = Math.max(6, Math.min(14, buttonTop - statusBarHeight));
    const capsuleBottom = validCapsule && capsule.bottom ? Math.max(capsule.bottom, buttonTop + buttonHeight) : buttonTop + buttonHeight;
    const navHeight = Math.max(capsuleBottom + navGap, statusBarHeight + buttonHeight + navGap * 2);
    const titleY = buttonTop + buttonHeight / 2;
    const menuRight = validCapsule && capsule.left ? Math.max(96, windowWidth - capsule.left + 12) : 116;
    return `padding-top:${statusBarHeight}px;height:${navHeight}px;padding-right:${menuRight}px;--nav-title-y:${titleY}px`;
  }
});
