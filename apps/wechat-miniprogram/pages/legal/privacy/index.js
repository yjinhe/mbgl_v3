const { openPrivacyContract } = require('../../../utils/privacy');

Page({
  data: {
    navStyle: ''
  },

  onLoad() {
    this.setData({ navStyle: getApp().globalData.navStyle });
  },

  onShow() {
    const app = typeof getApp === 'function' ? getApp() : null;
    if (app && typeof app.syncNavStyle === 'function') app.syncNavStyle(this);
  },

  back() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/home/index' });
  },

  openWechatPrivacy() {
    openPrivacyContract();
  }
});
