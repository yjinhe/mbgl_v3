const { clearPendingRecord, doLogin, getPendingRecord, loadAppData } = require('../../utils/page');
const { getToken, request } = require('../../utils/api');
const { newRecordRequestId, removeRecordDraft } = require('../../utils/record-draft');
const { prepareAvatar } = require('../../utils/avatar');
const {
  captureDataLease,
  isPageFresh,
  isDataLeaseCurrent,
  markPageFresh,
  markProfileChanged,
  markRecordsChanged
} = require('../../utils/data-cache');
const { demoMe, demoOverview } = require('../../utils/demo');
const { hasConsent } = require('../../utils/privacy');
const {
  enabledTemplateMetrics,
  loadReminders,
  quotaEmptyMetrics,
  reportSubscriptions,
  requestSubscribe
} = require('../../utils/reminders');
const { checkin, loadMedications, pendingCount } = require('../../utils/medications');
const {
  clearRecordReturnPath,
  setRecordMetric,
  setRecordReturnPath,
  setStatMetric,
  syncTabBar
} = require('../../utils/tabbar');
const {
  fmtMD,
  fmtTime,
  greetingAt,
  localDateLine,
  toDateInput,
  toTimeInput
} = require('../../utils/format');
const {
  metrics,
  glucoseStatus,
  displayGlucoseValue,
  neutralStatusLabel,
  statusClass,
  statusStyle,
  periodNames
} = require('../../utils/metrics');

const HOME_CACHE_DOMAINS = ['records', 'profile'];

function vibrateLight() {
  // Disabled: keep tap feedback visually calm without vibration or wobble.
}

function firstPendingMedication(today) {
  const slots = today && Array.isArray(today.slots) ? today.slots : [];
  for (const slot of slots) {
    const items = Array.isArray(slot.items) ? slot.items : [];
    for (const item of items) {
      if (!item.taken) {
        return {
          day: today.day,
          slot: slot.time,
          medicationId: item.medicationId,
          name: item.name
        };
      }
    }
  }
  return null;
}

Page({
  data: {
    authed: false,
    loading: true,
    greeting: greetingAt(),
    dateLine: localDateLine(),
    todayCount: 0,
    me: null,
    overview: null,
    heroMetric: 'glucose',
    activeHero: null,
    overviewItems: [],
    rhythmCards: [],
    recordedRhythmCards: [],
    emptyRhythmCards: [],
    allMetricsEmpty: true,
    streakMessage: '',
    consentChecked: false,
    nicknamePromptOn: false,
    nicknameDraft: '',
    avatarDraft: '',
    avatarDirty: false,
    processingAvatar: false,
    savingNickname: false,
    savingPendingRecord: false,
    pendingRecordSummary: '',
    pendingRecordTimeText: '',
    pendingRecordError: '',
    promptNicknameAfterLoad: false,
    pendingRecordAfterLoad: false,
    reminderQuotaEmpty: false,
    reminderPreparing: false,
    medicationPending: 0,
    hasMedications: false,
    nextMedication: null,
    recentTakenMed: null,
    takingMedication: false,
    navStyle: ''
  },

  onLoad(options = {}) {
    const pending = getPendingRecord();
    const pendingPresentation = this.pendingRecordPresentation(pending);
    this.setData({
      navStyle: getApp().globalData.navStyle,
      consentChecked: hasConsent(),
      promptNicknameAfterLoad: options.promptNickname === '1',
      pendingRecordAfterLoad: options.pendingRecord === '1' || Boolean(pending),
      pendingRecordSummary: pendingPresentation.summary,
      pendingRecordTimeText: pendingPresentation.timeText
    });
  },

  async onShow() {
    syncTabBar(this);
    const app = typeof getApp === 'function' ? getApp() : null;
    if (app && typeof app.syncNavStyle === 'function') app.syncNavStyle(this);
    else if (app && typeof app.refreshNavStyle === 'function') {
      const freshNavStyle = app.refreshNavStyle();
      if (freshNavStyle && freshNavStyle !== this.data.navStyle) this.setData({ navStyle: freshNavStyle });
    }
    let data = this.data.authed ? { me: this.data.me, overview: this.data.overview } : null;
    if (!this.isDataFresh()) {
      const refreshed = await this.refresh();
      if (refreshed === false) return;
      data = refreshed;
      this.markDataFresh();
    } else if (this.data.authed) {
      this.syncReminderQuota();
      this.syncMedicationPending();
    }
    if (data && this.data.pendingRecordAfterLoad && !this.data.pendingRecordError) {
      await this.savePendingRecord();
    }
    if (data && this.data.promptNicknameAfterLoad) {
      this.setData({ promptNicknameAfterLoad: false });
      this.maybePromptNickname();
    }
  },

  onHide() {
    clearTimeout(this._undoMedTimer);
    if (this.data.recentTakenMed) this.setData({ recentTakenMed: null });
  },

  onUnload() {
    clearTimeout(this._undoMedTimer);
  },

  async login() {
    if (!this.data.consentChecked) {
      wx.showToast({ title: '请先阅读并同意用户协议和隐私政策', icon: 'none' });
      return;
    }
    const loggedIn = await doLogin(this, null, { acceptConsent: true });
    if (!loggedIn) return;
    const data = await this.refresh();
    if (data === false) return;
    this.markDataFresh();
    await this.savePendingRecord();
    this.maybePromptNickname();
  },

  async savePendingRecord() {
    if (this.data.savingPendingRecord) return false;
    const pending = getPendingRecord();
    if (!pending || !pending.metric || !pending.data) {
      if (this.data.pendingRecordAfterLoad) this.setData({ pendingRecordAfterLoad: false });
      return false;
    }
    const requestToken = getToken();
    if (!requestToken || !this.data.authed) return false;
    const ownerId = this.data.me && this.data.me.id;
    if (pending.ownerId && pending.ownerId !== ownerId) {
      clearPendingRecord();
      this.clearPendingRecordState();
      return false;
    }
    if (!pending.clientRequestId) pending.clientRequestId = newRecordRequestId();
    pending.ownerId = ownerId;
    const lease = captureDataLease(requestToken, []);
    try {
      wx.setStorageSync('tangji_pending_record', pending);
      this.setData({ savingPendingRecord: true, pendingRecordError: '' });
      const result = await request(`/api/app/records/${pending.metric}`, {
        method: 'POST', data: pending.data, header: { 'Idempotency-Key': pending.clientRequestId }
      });
      if (!isDataLeaseCurrent(lease, getToken())) {
        this.clearPendingRecordState();
        return false;
      }
      clearPendingRecord();
      removeRecordDraft(ownerId, pending.metric);
      markRecordsChanged();
      this.clearPendingRecordState();
      const refreshed = await this.refresh();
      if (refreshed !== false) this.markDataFresh();
      this.showPendingSaveSuccess(pending, result || {});
      return true;
    } catch (error) {
      if (!isDataLeaseCurrent(lease, getToken())) return false;
      const message = error.message || '记录保存失败，请重试';
      const presentation = this.pendingRecordPresentation(pending);
      this.setData({
        pendingRecordAfterLoad: true,
        pendingRecordSummary: presentation.summary,
        pendingRecordTimeText: presentation.timeText,
        pendingRecordError: message
      });
      wx.showToast({ title: message, icon: 'none' });
      return false;
    } finally {
      this.setData({ savingPendingRecord: false });
    }
  },

  pendingRecordPresentation(pending, savedRecord) {
    if (!pending || !pending.metric || !pending.data) return { summary: '', timeText: '' };
    const data = Object.assign({}, pending.data, savedRecord || {});
    let summary = '健康记录';
    if (pending.metric === 'glucose') {
      const value = data.displayValue != null ? data.displayValue : data.value;
      const unit = data.displayUnit || (pending.data.unit === 'mgdl' ? 'mg/dL' : 'mmol/L');
      summary = `血糖 ${value != null ? value : '—'} ${unit}`;
    } else if (pending.metric === 'bp') {
      summary = `血压 ${data.sbp || '—'}/${data.dbp || '—'} mmHg`;
      if (data.pulse) summary += `，脉搏 ${data.pulse}`;
    } else if (pending.metric === 'lipid') {
      const labels = { tc: 'TC', tg: 'TG', ldl: 'LDL-C', hdl: 'HDL-C' };
      const values = Object.keys(labels)
        .filter((key) => data[key] !== undefined && data[key] !== null && data[key] !== '')
        .map((key) => `${labels[key]} ${data[key]}`);
      summary = values.length ? `血脂 ${values.join('、')}` : '血脂记录';
    } else if (pending.metric === 'uric') {
      summary = `尿酸 ${data.value != null ? data.value : '—'} μmol/L`;
    }
    const measuredAt = data.measuredAt ? new Date(data.measuredAt) : null;
    const timeText = measuredAt && !Number.isNaN(measuredAt.getTime())
      ? `${fmtMD(measuredAt)} ${fmtTime(measuredAt)}`
      : '刚刚';
    return { summary, timeText };
  },

  clearPendingRecordState() {
    this.setData({
      pendingRecordAfterLoad: false,
      pendingRecordSummary: '',
      pendingRecordTimeText: '',
      pendingRecordError: ''
    });
  },

  showPendingSaveSuccess(pending, result) {
    const presentation = this.pendingRecordPresentation(pending, result.record);
    const status = result.safetyAlert === 'low' ? '明显偏低' : '明显偏高';
    const safetyNotice = result.safetyAlert
      ? `\n\n本次数值${status}，请核对录入是否正确；如有不适，请及时咨询专业医疗机构。`
      : '';
    wx.showModal({
      title: result.safetyAlert ? '记录已保存，请留意' : '记录已保存',
      content: `${presentation.summary}\n记录时间：${presentation.timeText}${safetyNotice}`,
      showCancel: false,
      confirmText: '知道了'
    });
  },

  editPendingRecord() {
    if (this.data.savingPendingRecord) return;
    const pending = getPendingRecord();
    if (!pending || !pending.metric || !pending.data) {
      this.clearPendingRecordState();
      wx.showToast({ title: '填写内容已不存在', icon: 'none' });
      return;
    }
    setRecordMetric(pending.metric);
    setRecordReturnPath('/pages/home/index');
    wx.switchTab({
      url: '/pages/record/index',
      success: () => {
        const restore = () => {
          const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
          const recordPage = pages.length ? pages[pages.length - 1] : null;
          if (!recordPage || recordPage.route !== 'pages/record/index' || !this.restorePendingDraft(recordPage, pending)) {
            wx.showToast({ title: '暂时无法恢复填写内容，请重试', icon: 'none' });
            return;
          }
          clearPendingRecord();
          this.clearPendingRecordState();
          if (typeof recordPage.showToast === 'function') {
            recordPage.showToast('填写内容已恢复，请修改后保存');
          }
        };
        if (typeof wx.nextTick === 'function') wx.nextTick(restore);
        else setTimeout(restore, 0);
      },
      fail: () => {
        setRecordMetric('');
        clearRecordReturnPath();
        wx.showToast({ title: '暂时无法返回，请重试', icon: 'none' });
      }
    });
  },

  restorePendingDraft(page, pending) {
    if (!page || typeof page.setData !== 'function' || typeof page.setMetricValue !== 'function') return false;
    const metric = pending.metric;
    const data = pending.data || {};
    if (!metrics.some((item) => item.key === metric)) return false;
    page.setMetricValue(metric);
    const measuredAt = data.measuredAt ? new Date(data.measuredAt) : new Date();
    const safeMeasuredAt = Number.isNaN(measuredAt.getTime()) ? new Date() : measuredAt;
    const patch = {
      dateValue: toDateInput(safeMeasuredAt),
      timeValue: toTimeInput(safeMeasuredAt),
      note: data.note || ''
    };
    const recommendedPeriod = typeof page.inferPeriod === 'function'
      ? page.inferPeriod(metric, safeMeasuredAt)
      : data.period;
    const restoredPeriod = data.period || recommendedPeriod;
    const periodWasManuallySelected = Boolean(restoredPeriod);
    patch.period = restoredPeriod;
    patch.recommendedPeriod = recommendedPeriod;
    patch.periodIsRecommended = restoredPeriod === recommendedPeriod;
    patch.periodRecommended = restoredPeriod === recommendedPeriod;
    patch.periodWasManuallySelected = periodWasManuallySelected;
    patch.periodHintText = typeof page.periodHintText === 'function'
      ? page.periodHintText(restoredPeriod, recommendedPeriod, periodWasManuallySelected)
      : '';
    patch.measurementTimeError = typeof page.measurementTimeError === 'function'
      ? page.measurementTimeError(patch.dateValue, patch.timeValue)
      : '';
    patch.measurementTimeValid = !patch.measurementTimeError;
    if (this.data.me) {
      patch.authed = true;
      patch.me = this.data.me;
    }

    if (metric === 'glucose') {
      let value = data.value;
      const currentUnit = this.data.me && this.data.me.unit
        ? this.data.me.unit
        : (page.data.me && page.data.me.unit ? page.data.me.unit : (data.unit || 'mmol'));
      if (value !== undefined && value !== null && data.unit && currentUnit !== data.unit) {
        value = currentUnit === 'mgdl' ? Math.round(Number(value) * 18) : (Number(value) / 18).toFixed(1);
      }
      const tags = Array.isArray(data.tags) ? data.tags : [];
      patch.value = value == null ? '' : String(value);
      patch.unitText = currentUnit === 'mgdl' ? 'mg/dL' : 'mmol/L';
      patch.tags = tags;
      patch.glucosePeriods = (page.data.glucosePeriods || []).map((item) => Object.assign({}, item, {
        active: item.key === patch.period,
        className: item.key === patch.period ? 'on' : ''
      }));
      patch.glucoseTags = (page.data.glucoseTags || []).map((item) => Object.assign({}, item, {
        active: tags.includes(item.name),
        className: tags.includes(item.name) ? 'on' : ''
      }));
    } else if (metric === 'bp') {
      const tags = Array.isArray(data.tags) ? data.tags : [];
      patch.sbp = data.sbp == null ? '' : String(data.sbp);
      patch.dbp = data.dbp == null ? '' : String(data.dbp);
      patch.pulse = data.pulse == null ? '' : String(data.pulse);
      patch.tags = tags;
      patch.bpPeriods = (page.data.bpPeriods || []).map((item) => Object.assign({}, item, {
        active: item.key === patch.period,
        className: item.key === patch.period ? 'on' : ''
      }));
      patch.bpTags = (page.data.bpTags || []).map((item) => Object.assign({}, item, {
        active: tags.includes(item.name),
        className: tags.includes(item.name) ? 'on' : ''
      }));
    } else if (metric === 'lipid') {
      patch.lipid = {
        tc: data.tc == null ? '' : String(data.tc),
        tg: data.tg == null ? '' : String(data.tg),
        ldl: data.ldl == null ? '' : String(data.ldl),
        hdl: data.hdl == null ? '' : String(data.hdl),
        fasting: data.fasting !== false
      };
      patch.lipidFastingClass = patch.lipid.fasting ? 'on' : '';
    } else {
      patch.value = data.value == null ? '' : String(data.value);
      patch.fasting = data.fasting !== false;
      patch.fastingClass = patch.fasting ? 'on' : '';
    }
    if (typeof page.decimalKeyPatch === 'function') {
      Object.assign(patch, page.decimalKeyPatch(metric, patch.unitText || page.data.unitText));
    }

    page._clientRequestId = pending.clientRequestId || '';
    page._requestFingerprint = JSON.stringify({ metric, data });
    page.setData(patch, () => {
      if (metric === 'lipid' && typeof page.updateLipidItems === 'function') page.updateLipidItems();
      if (typeof page.updateLive === 'function') page.updateLive();
      if (typeof page.captureMetricDraft === 'function') page.captureMetricDraft(metric);
    });
    return true;
  },

  discardPendingRecord() {
    if (this.data.savingPendingRecord) return;
    wx.showModal({
      title: '放弃这次记录？',
      content: '填写的内容将被删除，之后无法恢复。',
      cancelText: '继续保留',
      confirmText: '确认放弃',
      confirmColor: '#D6453D',
      success: (result) => {
        if (!result.confirm) return;
        clearPendingRecord();
        this.clearPendingRecordState();
        wx.showToast({ title: '已放弃本次记录', icon: 'none' });
      }
    });
  },

  maybePromptNickname() {
    const me = this.data.me;
    if (me && (me.nickname === '微信用户' || !me.avatarUrl)) {
      this.setData({
        nicknamePromptOn: true,
        nicknameDraft: me.nickname === '微信用户' ? '' : me.nickname,
        avatarDraft: me.avatarUrl || '',
        avatarDirty: false
      });
    }
  },

  async onChooseAvatar(event) {
    const filePath = event.detail && event.detail.avatarUrl;
    if (!filePath || this.data.processingAvatar) return;
    const lease = captureDataLease(getToken(), []);
    try {
      this.setData({ processingAvatar: true });
      const avatarDraft = await prepareAvatar(filePath);
      if (!isDataLeaseCurrent(lease, getToken())) return;
      this.setData({ avatarDraft, avatarDirty: true });
    } catch (error) {
      wx.showToast({ title: error.message || '头像处理失败', icon: 'none' });
    } finally {
      this.setData({ processingAvatar: false });
    }
  },

  onNicknameInput(event) {
    this.setData({ nicknameDraft: event.detail.value });
  },

  skipNickname() {
    this.setData({
      nicknamePromptOn: false,
      nicknameDraft: '',
      avatarDraft: '',
      avatarDirty: false,
      processingAvatar: false,
      savingNickname: false
    });
  },

  async saveNickname(event) {
    const submitted = event && event.detail && event.detail.value && event.detail.value.nickname;
    const nickname = String(submitted || this.data.nicknameDraft || '').trim();
    const updates = {};
    if (nickname) updates.nickname = nickname;
    if (this.data.avatarDirty && this.data.avatarDraft) updates.avatarUrl = this.data.avatarDraft;
    if (!Object.keys(updates).length) {
      wx.showToast({ title: '请选择头像或填写称呼', icon: 'none' });
      return;
    }
    if (this.data.savingNickname || this.data.processingAvatar) return;
    try {
      this.setData({ savingNickname: true });
      const requestToken = getToken();
      const lease = captureDataLease(requestToken, []);
      const updated = await request('/api/app/me', { method: 'PATCH', data: updates });
      if (!isDataLeaseCurrent(lease, getToken())) return;
      const nextMe = Object.assign({}, this.data.me, updated || {}, {
        nickname: (updated && updated.nickname) || nickname || this.data.me.nickname,
        avatarUrl: (updated && updated.avatarUrl) || this.data.me.avatarUrl
      });
      this.setData({
        nicknamePromptOn: false,
        nicknameDraft: '',
        avatarDraft: '',
        avatarDirty: false,
        me: nextMe
      });
      markProfileChanged(getToken(), nextMe);
      this.markDataFresh();
      wx.showToast({ title: '资料已保存', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error.message || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingNickname: false });
    }
  },

  toggleConsent() {
    this.setData({ consentChecked: !this.data.consentChecked });
  },

  goTerms() {
    wx.navigateTo({ url: '/pages/legal/terms/index' });
  },

  goPrivacy() {
    wx.navigateTo({ url: '/pages/legal/privacy/index' });
  },

  goWeeklyReport() {
    wx.navigateTo({ url: '/pages/weekly-report/index' });
  },

  selectHeroMetric(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const metric = dataset.metric;
    if (!metric || metric === this.data.heroMetric) return;
    const cards = this.data.overviewItems || [];
    const activeHero = cards.find((card) => card.key === metric);
    if (!activeHero) return;
    vibrateLight();
    const rhythmCards = cards.filter((card) => card.key !== metric);
    this.setData({
      heroMetric: metric,
      activeHero,
      rhythmCards,
      recordedRhythmCards: rhythmCards.filter((card) => !card.empty),
      emptyRhythmCards: rhythmCards.filter((card) => card.empty)
    });
    if (dataset.scrollTop === '1' && typeof wx !== 'undefined' && typeof wx.pageScrollTo === 'function') {
      wx.pageScrollTo({ scrollTop: 0, duration: 220 });
    }
  },

  async refresh() {
    if (
      this._refreshPromise
        && this._refreshLease
        && isDataLeaseCurrent(this._refreshLease, getToken())
    ) return this._refreshPromise;

    const lease = captureDataLease(getToken(), HOME_CACHE_DOMAINS);
    const refreshPromise = this.performRefresh(lease);
    this._refreshPromise = refreshPromise;
    this._refreshLease = lease;
    try {
      return await refreshPromise;
    } finally {
      if (this._refreshPromise === refreshPromise) {
        this._refreshPromise = null;
        this._refreshLease = null;
      }
    }
  },

  async performRefresh(lease) {
    const data = await loadAppData(this);
    if (data === false) {
      if (this.data.loading) this.setData({ loading: false });
      return false;
    }
    if (!isDataLeaseCurrent(lease, getToken())) return false;
    const isDemo = !data;
    const overview = isDemo ? demoOverview() : (data.overview || {});
    const me = isDemo ? demoMe : (data.me || {});
    const cards = metrics.map((metric) => this.decorateMetric(metric, overview[metric.key], me));
    const streak = overview.streak || 0;
    const heroMetric = cards.some((card) => card.key === this.data.heroMetric) ? this.data.heroMetric : 'glucose';
    const activeHero = cards.find((card) => card.key === heroMetric) || cards[0];
    const rhythmCards = cards.filter((card) => card.key !== heroMetric);
    this.setData({
      authed: !isDemo,
      loading: false,
      me,
      overview,
      greeting: greetingAt(),
      dateLine: localDateLine(),
      todayCount: overview.todayCount || 0,
      streak,
      streakMessage: streak > 0
        ? `已经坚持记录 ${streak} 天，每一次记录都值得肯定`
        : '从今天开始记录，慢慢坚持，我们一直陪着您',
      heroMetric,
      activeHero,
      overviewItems: cards,
      rhythmCards,
      recordedRhythmCards: rhythmCards.filter((card) => !card.empty),
      emptyRhythmCards: rhythmCards.filter((card) => card.empty),
      allMetricsEmpty: cards.every((card) => card.empty)
    });
    if (isDemo) {
      this._reminders = null;
      this._medications = null;
      if (this.data.reminderQuotaEmpty) this.setData({ reminderQuotaEmpty: false });
      if (this.data.medicationPending || this.data.hasMedications || this.data.nextMedication) {
        this.setData({ medicationPending: 0, hasMedications: false, nextMedication: null });
      }
    } else {
      this.syncReminderQuota();
      this.syncMedicationPending();
    }
    return data;
  },

  syncMedicationPending() {
    const token = getToken();
    if (!token) return Promise.resolve(null);
    return loadMedications().then((state) => {
      if (getToken() !== token) return null;
      this._medications = state;
      const pending = pendingCount(state.today);
      const hasMedications = Array.isArray(state.medications) && state.medications.length > 0;
      const nextMedication = firstPendingMedication(state.today);
      this.setData({
        medicationPending: pending,
        hasMedications,
        nextMedication
      });
      return state;
    }).catch(() => null);
  },

  async quickTakeMedication() {
    const next = this.data.nextMedication;
    if (!this.data.authed || !next || this.data.takingMedication) return;
    const medState = this._medications;
    const templates = medState && medState.template && medState.reminder && medState.reminder.enabled
      ? { medication: medState.template }
      : {};
    // Synchronous inside tap gesture for WeChat one-time subscription.
    const subscribing = requestSubscribe(templates, ['medication']);
    const token = getToken();
    vibrateLight();
    this.setData({ takingMedication: true });
    try {
      const today = await checkin({
        day: next.day,
        slot: next.slot,
        medicationId: next.medicationId,
        taken: true
      });
      if (getToken() !== token) return;
      const pending = pendingCount(today);
      clearTimeout(this._undoMedTimer);
      this.setData({
        medicationPending: pending,
        nextMedication: firstPendingMedication(today),
        recentTakenMed: {
          day: next.day,
          slot: next.slot,
          medicationId: next.medicationId,
          name: next.name
        }
      });
      this._undoMedTimer = setTimeout(() => {
        if (this.data.recentTakenMed) this.setData({ recentTakenMed: null });
      }, 3500);
      wx.showToast({ title: `已记：${next.name}`, icon: 'none' });
      subscribing.then((res) => {
        if (res && Array.isArray(res.accepted) && res.accepted.length) {
          reportSubscriptions(res.accepted);
        }
      }).catch(() => {});
    } catch (error) {
      if (getToken() !== token) return;
      wx.showToast({ title: error.message || '记录失败，请重试', icon: 'none' });
    } finally {
      this.setData({ takingMedication: false });
    }
  },

  async undoQuickMedication() {
    const recent = this.data.recentTakenMed;
    if (!this.data.authed || !recent || this.data.takingMedication) return;
    clearTimeout(this._undoMedTimer);
    const token = getToken();
    vibrateLight();
    this.setData({ takingMedication: true });
    try {
      const today = await checkin({
        day: recent.day,
        slot: recent.slot,
        medicationId: recent.medicationId,
        taken: false
      });
      if (getToken() !== token) return;
      this.setData({
        medicationPending: pendingCount(today),
        nextMedication: firstPendingMedication(today),
        recentTakenMed: null
      });
      wx.showToast({ title: `已撤销：${recent.name}`, icon: 'none' });
    } catch (error) {
      if (getToken() !== token) return;
      wx.showToast({ title: error.message || '撤销失败，请重试', icon: 'none' });
    } finally {
      this.setData({ takingMedication: false });
    }
  },

  goMedications() {
    wx.navigateTo({ url: '/pages/medications/index' });
  },

  syncReminderQuota() {
    const token = getToken();
    if (!token) return Promise.resolve(null);
    return loadReminders().then((state) => {
      if (getToken() !== token) return null;
      this._reminders = state;
      const empty = quotaEmptyMetrics(state).length > 0;
      if (empty !== this.data.reminderQuotaEmpty) this.setData({ reminderQuotaEmpty: empty });
      return state;
    }).catch(() => null);
  },

  async prepareReminders() {
    const state = this._reminders;
    if (this.data.reminderPreparing || !this.data.authed || !state) return;
    const subscribing = requestSubscribe(state.templates, enabledTemplateMetrics(state));
    const token = getToken();
    this.setData({ reminderPreparing: true });
    try {
      const result = await subscribing;
      await reportSubscriptions(result && result.accepted);
      if (getToken() !== token) return;
      this.setData({ reminderQuotaEmpty: false });
      wx.showToast({ title: '明天的提醒准备好了', icon: 'none' });
    } finally {
      this.setData({ reminderPreparing: false });
    }
  },

  isDataFresh() {
    return isPageFresh(this, 'home', HOME_CACHE_DOMAINS, getToken());
  },

  markDataFresh() {
    markPageFresh(this, 'home', HOME_CACHE_DOMAINS, getToken());
  },

  decorateMetric(metric, entry, me) {
    const latest = entry && entry.latest;
    if (!latest) {
      return {
        key: metric.key,
        name: metric.name,
        unit: metric.unit,
        unitText: metric.key === 'glucose' ? (me.unit === 'mgdl' ? 'mg/dL' : 'mmol/L') : metric.unit,
        isGlucose: metric.key === 'glucose',
        isBp: metric.key === 'bp',
        isLipid: metric.key === 'lipid',
        isUric: metric.key === 'uric',
        empty: true,
        hasGauge: false,
        overviewState: 'empty',
        overviewStatusLabel: '未记录'
      };
    }
    const target = Object.assign({ fastingLow: 4.4, fastingHigh: 7, postMealHigh: 10 }, me.target || {});
    const status = metric.key === 'glucose'
      ? glucoseStatus(latest.valueMmol, latest.period, target)
      : (latest.status || { key: 'ok', label: '达标' });
    const card = {
      key: metric.key,
      name: metric.name,
      unit: metric.unit,
      unitText: metric.unit,
      isGlucose: metric.key === 'glucose',
      isBp: metric.key === 'bp',
      isLipid: metric.key === 'lipid',
      isUric: metric.key === 'uric',
      latest,
      empty: false,
      hasGauge: false,
      compactValue: false,
      statusClass: statusClass(status),
      statusStyle: statusStyle(status),
      statusLabel: neutralStatusLabel(status),
      overviewState: status.key === 'ok' ? 'ok' : 'alert',
      overviewStatusLabel: status.key === 'ok' ? '达标' : neutralStatusLabel(status),
      dateText: toDateInput(new Date(latest.measuredAt)),
      overviewDateText: fmtMD(latest.measuredAt),
      shortDateText: toDateInput(new Date(latest.measuredAt)).slice(5).replace('-', '/'),
      timeText: fmtTime(latest.measuredAt),
      periodText: periodNames[latest.period] || latest.periodName || ''
    };
    if (metric.key === 'glucose') {
      card.valueText = displayGlucoseValue(latest.valueMmol, me.unit);
      card.unitText = me.unit === 'mgdl' ? 'mg/dL' : 'mmol/L';
      const fastingPeriods = ['fasting', 'before_lunch', 'before_dinner', 'bedtime', 'dawn'];
      const low = Number(target.fastingLow);
      const high = Number(fastingPeriods.includes(latest.period) ? target.fastingHigh : target.postMealHigh);
      const gaugeMax = Math.max(20, Math.ceil(Number(latest.valueMmol) / 5) * 5, Math.ceil(high + 2));
      card.hasGauge = true;
      card.targetText = `${card.periodText || '当前时段'}参考 ${displayGlucoseValue(low, me.unit)}–${displayGlucoseValue(high, me.unit)} ${card.unitText}`;
      card.bandLeft = `${low / gaugeMax * 100}%`;
      card.bandWidth = `${(high - low) / gaugeMax * 100}%`;
      card.dotLeft = `${Math.max(0, Math.min(100, Number(latest.valueMmol) / gaugeMax * 100))}%`;
      card.gaugeMinText = displayGlucoseValue(0, me.unit);
      card.gaugeMidText = displayGlucoseValue(gaugeMax / 2, me.unit);
      card.gaugeMaxText = displayGlucoseValue(gaugeMax, me.unit);
    } else if (metric.key === 'bp') {
      card.valueText = `${latest.sbp}/${latest.dbp}`;
      card.compactValue = true;
      card.extraText = latest.pulse ? `脉搏 ${latest.pulse}` : '';
      card.hasGauge = true;
      card.targetText = '正常参考 <135 / <85 mmHg';
      const bpMin = 60;
      const bpMax = Math.max(200, Math.ceil(Number(latest.sbp) / 20) * 20);
      const bpSpan = bpMax - bpMin;
      card.bandLeft = `${(90 - bpMin) / bpSpan * 100}%`;
      card.bandWidth = `${(135 - 90) / bpSpan * 100}%`;
      card.dotLeft = `${Math.max(0, Math.min(100, (Number(latest.sbp) - bpMin) / bpSpan * 100))}%`;
      card.gaugeMinText = String(bpMin);
      card.gaugeMidText = String(Math.round((bpMin + bpMax) / 2));
      card.gaugeMaxText = String(bpMax);
    } else if (metric.key === 'lipid') {
      const parts = [
        { abbr: 'TC', value: latest.tc != null ? Number(latest.tc).toFixed(2) : '—' },
        { abbr: 'TG', value: latest.tg != null ? Number(latest.tg).toFixed(2) : '—' },
        { abbr: 'LDL', value: latest.ldl != null ? Number(latest.ldl).toFixed(2) : '—' },
        { abbr: 'HDL', value: latest.hdl != null ? Number(latest.hdl).toFixed(2) : '—' }
      ];
      const firstValid = parts.find((item) => item.value !== '—');
      card.valueText = firstValid ? `${firstValid.abbr} ${firstValid.value}` : '已记录';
      card.compactValue = true;
      card.lipidParts = parts;
      card.targetText = latest.fasting === false ? '非空腹化验' : '空腹化验';
    } else if (metric.key === 'uric') {
      card.valueText = String(latest.value);
      const upper = me.sex === 'female' ? 360 : 420;
      const uricMax = Math.max(600, Math.ceil(Number(latest.value) / 100) * 100);
      card.hasGauge = true;
      card.targetText = `参考上限 ≤${upper} μmol/L`;
      card.bandLeft = `${150 / uricMax * 100}%`;
      card.bandWidth = `${(upper - 150) / uricMax * 100}%`;
      card.dotLeft = `${Math.max(0, Math.min(100, Number(latest.value) / uricMax * 100))}%`;
      card.gaugeMinText = '0';
      card.gaugeMidText = String(Math.round(uricMax / 2));
      card.gaugeMaxText = String(uricMax);
    }
    return card;
  },

  goStats(event) {
    const metric = event.currentTarget.dataset.metric || this.data.heroMetric || 'glucose';
    setStatMetric(metric);
    wx.switchTab({
      url: '/pages/stats/index',
      fail: () => setStatMetric('')
    });
  },

  goRecord(event) {
    const metric = event.currentTarget.dataset.metric || this.data.heroMetric || 'glucose';
    vibrateLight();
    setRecordMetric(metric);
    setRecordReturnPath('/pages/home/index');
    wx.switchTab({
      url: '/pages/record/index',
      fail: () => {
        setRecordMetric('');
        clearRecordReturnPath();
      }
    });
  },

  onShareAppMessage() {
    return {
      title: '糖迹 · 清爽大字的血糖血压个人记录本',
      path: '/pages/home/index'
    };
  }
});
