const {
  POST_MEAL_PERIODS,
  bpStatus,
  displayGlucoseValue,
  glucoseStatus,
  glucoseUnitText,
  lipidItemStatus,
  lipidItems,
  neutralStatusLabel,
  periodNames,
  statusClass,
  statusColor,
  uricStatus
} = require('./metrics');

const DAY_MS = 86400000;
const PERIOD_FILTERS = [
  { key: 'all', name: '全部', description: '全部时段' },
  { key: 'fasting', name: '空腹', description: '空腹' },
  { key: 'post_meal', name: '餐后', description: '全部餐后时段' },
  { key: 'post_meal_1h', name: '餐一', description: '餐后1小时' },
  { key: 'post_meal_2h', name: '餐二', description: '餐后2小时' }
];

function dateParts(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value, time: '' };
  const date = new Date(new Date(value).getTime() + 8 * 3600000);
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' };
  const iso = date.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function seriesPoints(data) {
  const series = data && data.series;
  return Array.isArray(series) ? series : (series && Array.isArray(series.points) ? series.points : []);
}

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function average(values) {
  const valid = values.filter((value) => value !== null);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function valueText(value, metric, unit) {
  if (finite(value) === null) return '—';
  if (metric === 'glucose') return displayGlucoseValue(value, unit);
  return metric === 'lipid' ? Number(value).toFixed(2) : String(Math.round(value));
}

function recordValues(metric, point, unit) {
  if (metric === 'glucose') return [`${valueText(point.valueMmol, metric, unit)} ${glucoseUnitText(unit)}`];
  if (metric === 'bp') return [`${valueText(point.sbp, metric)}/${valueText(point.dbp, metric)} mmHg${finite(point.pulse) !== null ? `  脉搏 ${point.pulse}` : ''}`];
  if (metric === 'uric') return [`${valueText(point.value, metric)} μmol/L`];
  return [
    `TC ${valueText(point.tc, metric)}  TG ${valueText(point.tg, metric)}`,
    `LDL-C ${valueText(point.ldl, metric)}  HDL-C ${valueText(point.hdl, metric)}`
  ];
}

function matchesPeriod(point, period) {
  if (period === 'all') return true;
  if (period === 'post_meal') return POST_MEAL_PERIODS.includes(point.period);
  return point.period === period;
}

function lipidOverallStatus(point) {
  const severity = { ok: 0, lo: 1, hi: 2, dhigh: 3, dlow: 3 };
  let worst = null;
  for (const item of lipidItems) {
    const val = finite(point[item.key]);
    if (val === null) continue;
    const st = lipidItemStatus(item.key, val);
    if (!worst || (severity[st.key] || 0) > (severity[worst.key] || 0)) worst = st;
  }
  return worst || { key: 'ok', label: '合适' };
}

function pointStatus(metric, point, target, sex) {
  if (metric === 'glucose') {
    const val = finite(point.valueMmol);
    return val === null ? null : glucoseStatus(val, point.period || 'random', target);
  }
  if (metric === 'bp') {
    const s = finite(point.sbp);
    const d = finite(point.dbp);
    return s !== null && d !== null ? bpStatus(s, d) : null;
  }
  if (metric === 'uric') {
    const val = finite(point.value);
    return val === null ? null : uricStatus(val, sex);
  }
  return lipidOverallStatus(point);
}

function dayStatus(metric, value, secondValue, period, lipidKey, target, sex) {
  if (value === null) return null;
  if (metric === 'glucose') {
    const evalPeriod = period === 'fasting' ? 'fasting' : 'post_meal_2h';
    return glucoseStatus(value, evalPeriod, target);
  }
  if (metric === 'bp') {
    return bpStatus(value, secondValue !== null ? secondValue : 80);
  }
  if (metric === 'uric') {
    return uricStatus(value, sex);
  }
  return lipidItemStatus(lipidKey, value);
}

function referenceSpec(metric, period, lipidKey, target, sex, unit) {
  const goals = Object.assign({ fastingLow: 4.4, fastingHigh: 7, postMealHigh: 10 }, target || {});
  if (metric === 'glucose') {
    const isFasting = period === 'fasting';
    const raw = Number(isFasting ? goals.fastingHigh : goals.postMealHigh);
    return {
      value: raw,
      label: `${isFasting ? '空腹上限' : '餐后上限'} ${displayGlucoseValue(raw, unit)}`
    };
  }
  if (metric === 'bp') {
    return { value: 135, label: '收缩压参考 135' };
  }
  if (metric === 'uric') {
    const upper = sex === 'female' ? 360 : 420;
    return { value: upper, label: `参考上限 ${upper}` };
  }
  const lipidRef = { tc: { value: 5.2, label: '参考 <5.2' }, tg: { value: 1.7, label: '参考 <1.7' }, ldl: { value: 3.4, label: '参考 <3.4' }, hdl: { value: 1.0, label: '参考 ≥1.0' } };
  return lipidRef[lipidKey] || lipidRef.tc;
}

function buildStatsView(data, options = {}) {
  const {
    metric = 'glucose',
    range = 7,
    period = 'all',
    lipidKey = 'tc',
    unit = 'mmol',
    target = null,
    sex = null,
    now = new Date()
  } = options;
  const today = dateParts(now).date;
  const todayMs = new Date(`${today}T00:00:00+08:00`).getTime();
  const from = dateParts(new Date(todayMs - (range - 1) * DAY_MS)).date;
  const points = seriesPoints(data).filter((point) => {
    const date = dateParts(point.measuredAt || point.date).date;
    return date >= from && date <= today && (metric !== 'glucose' || matchesPeriod(point, period));
  }).slice().sort((a, b) => String(a.measuredAt || a.date).localeCompare(String(b.measuredAt || b.date)));
  const primaryKey = metric === 'glucose' ? 'valueMmol' : metric === 'bp' ? 'sbp' : metric === 'lipid' ? lipidKey : 'value';
  const primary = points.map((point) => finite(point[primaryKey]));
  const secondary = metric === 'bp' ? points.map((point) => finite(point.dbp)) : [];
  const primaryValid = primary.filter((value) => value !== null);
  const displayUnit = metric === 'glucose' ? glucoseUnitText(unit) : metric === 'bp' ? 'mmHg' : metric === 'uric' ? 'μmol/L' : 'mmol/L';
  const selectedLipid = lipidItems.find((item) => item.key === lipidKey) || lipidItems[0];
  const selectedPeriod = PERIOD_FILTERS.find((item) => item.key === period) || PERIOD_FILTERS[0];
  const caption = metric === 'glucose' ? selectedPeriod.description : metric === 'bp' ? '收缩压 / 舒张压' : metric === 'lipid' ? `${selectedLipid.name} ${selectedLipid.abbr}` : '尿酸';
  const days = Array.from({ length: range }, (_, index) => {
    const date = dateParts(new Date(todayMs - (range - 1 - index) * DAY_MS)).date;
    const items = points.filter((point) => dateParts(point.measuredAt || point.date).date === date);
    const value = average(items.map((point) => finite(point[primaryKey])));
    const secondValue = metric === 'bp' ? average(items.map((point) => finite(point.dbp))) : null;
    const st = dayStatus(metric, value, secondValue, period, lipidKey, target, sex);
    const barColor = st ? statusColor[st.key] : '#19A77E';
    return {
      id: date,
      scrollId: `bar-${date}`,
      dateText: date.slice(5).replace('-', '/'),
      count: items.filter((point) => finite(point[primaryKey]) !== null).length,
      value,
      secondValue,
      valueText: valueText(value, metric, unit),
      secondText: valueText(secondValue, metric, unit),
      missing: value === null,
      statusClass: st ? statusClass(st) : '',
      barColor
    };
  });
  const ref = referenceSpec(metric, period, lipidKey, target, sex, unit);
  const peak = Math.max(0, ...days.flatMap((day) => [day.value || 0, day.secondValue || 0]));
  const chartPeak = peak > 0 ? Math.max(peak, ref ? ref.value : 0) : 0;
  const scaleMax = chartPeak > 0 ? Math.ceil(chartPeak * 1.15 * (metric === 'glucose' || metric === 'lipid' ? 10 : 1)) / (metric === 'glucose' || metric === 'lipid' ? 10 : 1) : 1;
  days.forEach((day) => {
    day.height = day.value === null ? 0 : day.value / scaleMax * 180;
    day.secondHeight = day.secondValue === null ? 0 : day.secondValue / scaleMax * 180;
  });
  const refBottom = peak > 0 ? Math.round((ref.value / scaleMax) * 180) : -1;
  const refLine = refBottom >= 14 && refBottom <= 174 ? { bottom: refBottom, label: ref.label } : null;
  const latestBarId = days.length ? days[days.length - 1].scrollId : '';
  const summary = [
    { label: metric === 'lipid' ? `${selectedLipid.abbr} 有数值` : '记录数', value: primaryValid.length, unit: '次' },
    { label: metric === 'bp' ? '平均收缩压' : '平均值', value: valueText(average(primary), metric, unit), unit: displayUnit },
    { label: metric === 'bp' ? '平均舒张压' : '最高值', value: valueText(metric === 'bp' ? average(secondary) : primaryValid.length ? Math.max(...primaryValid) : null, metric, unit), unit: displayUnit },
    { label: metric === 'bp' ? '最近一次' : '最低值', value: metric === 'bp' && points.length ? `${valueText(points[points.length - 1].sbp, metric)}/${valueText(points[points.length - 1].dbp, metric)}` : valueText(primaryValid.length ? Math.min(...primaryValid) : null, metric, unit), unit: displayUnit }
  ];
  return {
    summary, bars: days, latestBarId, hasBars: primaryValid.length > 0, chartCaption: caption, chartUnit: displayUnit,
    chartMax: valueText(scaleMax, metric, unit), refLine, rangeText: `${from.replace(/-/g, '/')} — ${today.replace(/-/g, '/')}`, totalCount: points.length,
    detailRows: points.slice().reverse().map((point, index) => {
      const date = dateParts(point.measuredAt || point.date);
      const st = pointStatus(metric, point, target, sex);
      return {
        id: point.id || `${date.date}:${date.time}:${index}`,
        recordId: point.id || '',
        raw: point,
        dateText: date.date.replace(/-/g, '/'),
        timeText: date.time,
        periodText: periodNames[point.period] || (metric === 'lipid' ? '化验' : ''),
        lines: recordValues(metric, point, unit),
        unitText: metric === 'lipid' ? '单位：mmol/L' : '',
        statusClass: st ? statusClass(st) : 'mut',
        statusLabel: st ? neutralStatusLabel(st) : '',
        statusColorValue: st ? statusColor[st.key] : '#7A8A85',
        tags: Array.isArray(point.tags) ? point.tags : [],
        note: typeof point.note === 'string' ? point.note.trim() : ''
      };
    })
  };
}

module.exports = { PERIOD_FILTERS, buildStatsView, dateParts, finite, recordValues, seriesPoints };
