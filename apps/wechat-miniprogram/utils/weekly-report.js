const {
  POST_MEAL_PERIODS,
  bpStatus,
  displayGlucoseValue,
  glucoseStatus,
  glucoseUnitText,
  metrics,
  neutralStatusLabel,
  periodNames,
  statusColor,
  uricStatus
} = require('./metrics');
const { dateParts, finite, recordValues, seriesPoints } = require('./stats-view');

const PAGE_SIZE = 8;
const IMAGE_WIDTH = 1000;
const FOOTNOTE = '仅供个人记录与家人沟通，不作为诊疗依据。';
const MEDICATION_LINE_HEIGHT = 56;
const COVER_CARD_GAP = 28;

function mean(values) {
  const valid = values.filter((v) => v !== null);
  return valid.length ? valid.reduce((sum, v) => sum + v, 0) / valid.length : null;
}

function buildCoverSummaryBlocks(metricRecords, unit, medicationSection, medicationText, target, sex) {
  const blocks = [];

  const gRecords = metricRecords.glucose || [];
  if (gRecords.length) {
    const unitLabel = glucoseUnitText(unit);
    const fastingVals = gRecords.filter((r) => r.period === 'fasting').map((r) => finite(r.valueMmol)).filter((v) => v !== null);
    const postVals = gRecords.filter((r) => POST_MEAL_PERIODS.includes(r.period)).map((r) => finite(r.valueMmol)).filter((v) => v !== null);
    const allVals = gRecords.map((r) => finite(r.valueMmol)).filter((v) => v !== null);
    const inTargetCount = gRecords.filter((r) => {
      const v = finite(r.valueMmol);
      return v !== null && glucoseStatus(v, r.period || 'random', target).key === 'ok';
    }).length;
    const okRate = gRecords.length ? Math.round((inTargetCount / gRecords.length) * 100) : 0;

    const kpis = [];
    if (fastingVals.length) {
      const avg = mean(fastingVals);
      const st = glucoseStatus(avg, 'fasting', target);
      kpis.push({
        label: `空腹均值（${fastingVals.length}次）`,
        value: displayGlucoseValue(avg, unit),
        unit: unitLabel,
        color: statusColor[st.key] || '#0E7E6B',
        statusLabel: neutralStatusLabel(st)
      });
    }
    if (postVals.length) {
      const avg = mean(postVals);
      const st = glucoseStatus(avg, 'post_meal_2h', target);
      kpis.push({
        label: `餐后均值（${postVals.length}次）`,
        value: displayGlucoseValue(avg, unit),
        unit: unitLabel,
        color: statusColor[st.key] || '#0E7E6B',
        statusLabel: neutralStatusLabel(st)
      });
    }
    if (!kpis.length && allVals.length) {
      const avg = mean(allVals);
      kpis.push({
        label: '本周均值',
        value: displayGlucoseValue(avg, unit),
        unit: unitLabel,
        color: '#0E7E6B',
        statusLabel: ''
      });
    }
    const minText = allVals.length ? displayGlucoseValue(Math.min(...allVals), unit) : '—';
    const maxText = allVals.length ? displayGlucoseValue(Math.max(...allVals), unit) : '—';
    blocks.push({
      metric: 'glucose',
      title: `血糖 · 本周共 ${gRecords.length} 次`,
      badge: `达标率 ${okRate}%`,
      color: '#0E7E6B',
      primary: kpis.map((k) => `${k.label.split('（')[0]} ${k.value}`).join(' · ') + ` ${unitLabel}`,
      secondary: `近7天波动范围 ${minText}–${maxText} ${unitLabel}`,
      kpis,
      height: 292
    });
  }

  const bpRecords = metricRecords.bp || [];
  if (bpRecords.length) {
    const sbpAvg = mean(bpRecords.map((r) => finite(r.sbp)));
    const dbpAvg = mean(bpRecords.map((r) => finite(r.dbp)));
    const latest = bpRecords[bpRecords.length - 1];
    const st = sbpAvg !== null && dbpAvg !== null ? bpStatus(Math.round(sbpAvg), Math.round(dbpAvg)) : { key: 'ok', label: '正常' };
    const kpis = [
      {
        label: '本周均值',
        value: sbpAvg !== null && dbpAvg !== null ? `${Math.round(sbpAvg)}/${Math.round(dbpAvg)}` : '—',
        unit: 'mmHg',
        color: statusColor[st.key] || '#19A77E',
        statusLabel: neutralStatusLabel(st)
      },
      {
        label: '最近一次',
        value: `${latest.sbp}/${latest.dbp}`,
        unit: finite(latest.pulse) !== null ? `脉搏 ${latest.pulse}` : 'mmHg',
        color: '#16302B',
        statusLabel: ''
      }
    ];
    blocks.push({
      metric: 'bp',
      title: `血压 · 本周共 ${bpRecords.length} 次`,
      badge: neutralStatusLabel(st),
      color: '#3E63C9',
      primary: `均值 ${kpis[0].value} mmHg`,
      secondary: `最近一次 ${latest.sbp}/${latest.dbp} mmHg${finite(latest.pulse) !== null ? ` · 脉搏 ${latest.pulse}` : ''}`,
      kpis,
      height: 286
    });
  }

  const lipidRecords = metricRecords.lipid || [];
  if (lipidRecords.length) {
    const latest = lipidRecords[lipidRecords.length - 1];
    const lines = recordValues('lipid', latest, unit);
    const cells = [
      { abbr: 'TC', value: finite(latest.tc) !== null ? Number(latest.tc).toFixed(2) : '—' },
      { abbr: 'TG', value: finite(latest.tg) !== null ? Number(latest.tg).toFixed(2) : '—' },
      { abbr: 'LDL-C', value: finite(latest.ldl) !== null ? Number(latest.ldl).toFixed(2) : '—' },
      { abbr: 'HDL-C', value: finite(latest.hdl) !== null ? Number(latest.hdl).toFixed(2) : '—' }
    ];
    blocks.push({
      metric: 'lipid',
      title: `血脂化验 · 本周共 ${lipidRecords.length} 次`,
      badge: 'mmol/L',
      color: '#C77B33',
      primary: lines[0],
      secondary: lines[1] || '',
      lipidCells: cells,
      height: 248
    });
  }

  const uricRecords = metricRecords.uric || [];
  if (uricRecords.length) {
    const avg = mean(uricRecords.map((r) => finite(r.value)));
    const latest = uricRecords[uricRecords.length - 1];
    const st = avg !== null ? uricStatus(Math.round(avg), sex) : { key: 'ok', label: '达标' };
    const kpis = [
      {
        label: '本周均值',
        value: avg !== null ? String(Math.round(avg)) : '—',
        unit: 'μmol/L',
        color: statusColor[st.key] || '#19A77E',
        statusLabel: neutralStatusLabel(st)
      },
      {
        label: '最近一次',
        value: String(latest.value),
        unit: 'μmol/L',
        color: '#16302B',
        statusLabel: ''
      }
    ];
    blocks.push({
      metric: 'uric',
      title: `尿酸 · 本周共 ${uricRecords.length} 次`,
      badge: neutralStatusLabel(st),
      color: '#7A5BBF',
      primary: avg !== null ? `均值 ${Math.round(avg)} μmol/L` : '已记录',
      secondary: `最近一次 ${latest.value} μmol/L`,
      kpis,
      height: 266
    });
  }

  if (medicationText) {
    const planned = Number(medicationSection && medicationSection.planned) || 0;
    const taken = Math.max(0, Number(medicationSection && medicationSection.taken) || 0);
    const ratio = planned > 0 ? Math.min(1, taken / planned) : 0;
    blocks.push({
      metric: 'medication',
      title: '常用药打卡',
      badge: planned > 0 ? `${taken} / ${planned} 次` : '',
      color: '#9A6E26',
      primary: medicationText,
      secondary: ratio >= 1 ? '本周按计划全部完成，继续保持' : '按时打卡，坚持就是最好的照护',
      progress: ratio,
      height: 232
    });
  }

  return blocks;
}

function buildWeeklyPages(report, options = {}) {
  const { unit = 'mmol', nickname = '', demo = false, target = null, sex = null } = options;
  const from = dateParts(report.from).date;
  const to = dateParts(report.to).date;
  const groups = [];
  const metricRecords = {};
  metrics.forEach((metric) => {
    const records = seriesPoints((report.sections || {})[metric.key]).filter((record) => {
      const date = dateParts(record.measuredAt || record.date).date;
      return date && date >= from && date <= to;
    }).slice().sort((a, b) => String(a.measuredAt || a.date).localeCompare(String(b.measuredAt || b.date)));
    metricRecords[metric.key] = records;
    const grouped = new Map();
    records.forEach((record) => {
      const key = metric.key === 'glucose' ? (record.period || 'unknown') : metric.key;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(record);
    });
    const periodOrder = ['fasting', 'post_meal_1h', 'post_meal_2h'];
    const ordered = Array.from(grouped.entries()).sort(([a], [b]) => {
      const ai = periodOrder.includes(a) ? periodOrder.indexOf(a) : periodOrder.length;
      const bi = periodOrder.includes(b) ? periodOrder.indexOf(b) : periodOrder.length;
      return ai - bi;
    });
    ordered.forEach(([key, items]) => {
      groups.push({
        title: `${metric.name}${metric.key === 'glucose' ? ` · ${periodNames[key] || '未标时段'}` : ''}`,
        metric: metric.key,
        color: metric.color,
        rows: items.map((record, index) => {
          const date = dateParts(record.measuredAt || record.date);
          let st = null;
          if (metric.key === 'glucose' && finite(record.valueMmol) !== null) st = glucoseStatus(finite(record.valueMmol), record.period || 'random', target);
          else if (metric.key === 'bp' && finite(record.sbp) !== null && finite(record.dbp) !== null) st = bpStatus(finite(record.sbp), finite(record.dbp));
          else if (metric.key === 'uric' && finite(record.value) !== null) st = uricStatus(finite(record.value), sex);
          return {
            id: record.id || `${metric.key}:${key}:${index}`,
            dateText: date.date.replace(/-/g, '/'),
            timeText: date.time,
            periodText: periodNames[record.period] || (metric.key === 'lipid' ? '化验' : ''),
            lines: recordValues(metric.key, record, unit),
            statusLabel: st ? neutralStatusLabel(st) : '',
            statusColor: st ? (statusColor[st.key] || '#0E7E6B') : metric.color
          };
        })
      });
    });
  });
  const totalRecords = groups.reduce((total, group) => total + group.rows.length, 0);
  const medicationSection = (report.sections || {}).medication;
  const medicationText = medicationLine(medicationSection);
  const rangeText = `${from.replace(/-/g, '/')} — ${to.replace(/-/g, '/')}`;
  const pages = [];

  if (totalRecords > 0) {
    const summaryBlocks = buildCoverSummaryBlocks(metricRecords, unit, medicationSection, medicationText, target, sex);
    const blocksTotalHeight = summaryBlocks.reduce((sum, b) => sum + b.height + COVER_CARD_GAP, 0);
    pages.push({
      isCover: true,
      title: '近7天一图总览',
      nickname,
      demo,
      rangeText,
      sectionTitle: '近7天一图总览',
      metric: 'summary',
      color: '#0F4B3E',
      groupCount: summaryBlocks.length,
      totalRecords,
      rows: [],
      summaryBlocks,
      width: IMAGE_WIDTH,
      height: 390 + blocksTotalHeight + 136,
      footnote: FOOTNOTE
    });
  }

  groups.forEach((group) => {
    for (let index = 0; index < group.rows.length; index += PAGE_SIZE) {
      const rows = group.rows.slice(index, index + PAGE_SIZE);
      const rowHeight = group.metric === 'lipid' ? 192 : 156;
      pages.push({
        title: '近7天健康记录', nickname, demo,
        rangeText,
        sectionTitle: group.title, metric: group.metric, color: group.color,
        groupCount: group.rows.length, totalRecords, rows, rowHeight,
        width: IMAGE_WIDTH, height: 356 + rows.length * rowHeight + 176,
        footnote: FOOTNOTE
      });
    }
  });
  pages.forEach((page, index) => { page.pageNumber = index + 1; page.pageCount = pages.length; });
  // Medication spec §3.6: one line after the metric sections, on the last
  // image, only when something was planned this week.
  if (medicationText && pages.length) {
    const last = pages[pages.length - 1];
    last.medicationText = medicationText;
    last.height += MEDICATION_LINE_HEIGHT;
  }
  return { pages, totalRecords, medicationText, rangeText };
}

function medicationLine(section) {
  const planned = Number(section && section.planned);
  const taken = Number(section && section.taken);
  if (!Number.isFinite(planned) || planned <= 0) return '';
  return `本周服药：计划 ${planned} 次，完成 ${Number.isFinite(taken) ? Math.max(0, taken) : 0} 次`;
}

function hasVectorPaths(ctx) {
  return typeof ctx.beginPath === 'function'
    && typeof ctx.arc === 'function'
    && typeof ctx.moveTo === 'function'
    && typeof ctx.lineTo === 'function'
    && typeof ctx.closePath === 'function'
    && typeof ctx.fill === 'function';
}

function roundedPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arc(x + w - radius, y + radius, radius, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arc(x + w - radius, y + h - radius, radius, 0, Math.PI / 2);
  ctx.lineTo(x + radius, y + h);
  ctx.arc(x + radius, y + h - radius, radius, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + radius);
  ctx.arc(x + radius, y + radius, radius, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, w, h, r, fill, stroke) {
  if (!hasVectorPaths(ctx)) {
    ctx.setFillStyle(fill);
    ctx.fillRect(x, y, w, h);
    return;
  }
  roundedPath(ctx, x, y, w, h, r);
  ctx.setFillStyle(fill);
  ctx.fill();
  if (stroke && typeof ctx.setStrokeStyle === 'function' && typeof ctx.stroke === 'function') {
    if (typeof ctx.setLineWidth === 'function') ctx.setLineWidth(2);
    ctx.setStrokeStyle(stroke);
    ctx.stroke();
  }
}

function fillHeroGradient(ctx, x, y, w, h, r, c1, c2) {
  let fill = c1;
  if (typeof ctx.createLinearGradient === 'function') {
    const grd = ctx.createLinearGradient(x, y, x + w, y + h);
    grd.addColorStop(0, c1);
    grd.addColorStop(1, c2);
    fill = grd;
  }
  fillRoundedRect(ctx, x, y, w, h, r, fill);
}

function drawCircle(ctx, cx, cy, r, fill) {
  if (!hasVectorPaths(ctx)) return;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.setFillStyle(fill);
  ctx.fill();
}

function drawWeeklyPage(ctx, page) {
  const text = (value, x, y, size, color = '#16302B') => {
    ctx.setFontSize(size);
    ctx.setFillStyle(color);
    ctx.fillText(String(value), x, y);
  };
  const fittingText = (value, x, y, size, maxWidth, color = '#16302B') => {
    let fontSize = size;
    ctx.setFontSize(fontSize);
    while (fontSize > 22 && ctx.measureText(String(value)).width > maxWidth) {
      fontSize -= 1;
      ctx.setFontSize(fontSize);
    }
    text(value, x, y, fontSize, color);
  };

  // Warm porcelain paper background
  ctx.setFillStyle('#F5F2EA');
  ctx.fillRect(0, 0, page.width, page.height);

  if (page.isCover && Array.isArray(page.summaryBlocks)) {
    // Deep Jade editorial postcard header
    fillHeroGradient(ctx, 40, 40, 920, 316, 40, '#164F42', '#0A2E26');
    drawCircle(ctx, 888, 108, 120, 'rgba(255,255,255,0.04)');
    drawCircle(ctx, 820, 290, 86, 'rgba(59,209,161,0.07)');

    // Top brand row + 7-day gold badge
    drawCircle(ctx, 92, 102, 11, '#3BD1A1');
    text(page.demo ? '糖迹 · 演示周卡' : '糖迹 · 家庭健康周卡', 118, 112, 30, '#8EE3C6');
    fillRoundedRect(ctx, 772, 76, 148, 52, 26, 'rgba(255,255,255,0.12)');
    text('近 7 天', 804, 112, 26, '#F4D58D');

    // Main title + range
    const ownerTitle = page.nickname && page.nickname !== '微信用户'
      ? `${page.nickname}的健康周报`
      : '近7天一图总览';
    fittingText(ownerTitle, 80, 198, 54, 830, '#FFFFFF');
    if (ownerTitle !== '近7天一图总览') {
      text('近7天一图总览', 80, 242, 26, '#9AC9BA');
    }
    text(`${page.rangeText}  ·  共记录 ${page.totalRecords} 条`, 80, 296, 28, '#CBE4DC');
    ctx.setFillStyle('rgba(255,255,255,0.12)');
    ctx.fillRect(80, 316, 840, 2);

    // Summary porcelain cards
    let cursorY = 386;
    page.summaryBlocks.forEach((block) => {
      const cardH = block.height;
      const isMed = block.metric === 'medication';
      const cardBg = isMed ? '#FDF9F0' : '#FFFEFB';
      const cardBorder = isMed ? '#E8D8B7' : '#E6E1D6';
      fillRoundedRect(ctx, 40, cursorY, 920, cardH, 32, cardBg, cardBorder);

      // Card header
      drawCircle(ctx, 88, cursorY + 54, 9, block.color);
      fittingText(block.title, 112, cursorY + 64, 30, 560, '#16302B');
      if (block.badge) {
        const badgeW = Math.max(146, Math.min(240, ctx.measureText(block.badge).width + 44));
        const badgeX = 920 - badgeW;
        fillRoundedRect(ctx, badgeX, cursorY + 30, badgeW, 46, 23, isMed ? '#F4E6C6' : '#E7F4EF');
        fittingText(block.badge, badgeX + 22, cursorY + 62, 24, badgeW - 32, isMed ? '#8B621D' : '#0F4B3E');
      }

      if (block.kpis && block.kpis.length) {
        const colCount = block.kpis.length;
        const colW = colCount === 2 ? 410 : 840;
        block.kpis.forEach((kpi, idx) => {
          const cx = 80 + idx * (colW + 20);
          fillRoundedRect(ctx, cx, cursorY + 94, colW, 134, 22, '#F7F5EF');
          fittingText(kpi.label, cx + 26, cursorY + 132, 24, colW - 44, '#5E726C');
          fittingText(kpi.value, cx + 26, cursorY + 202, 56, colW - 140, kpi.color);
          const valW = Math.min(colW - 150, ctx.measureText(kpi.value).width);
          text(kpi.unit, cx + 36 + valW, cursorY + 198, 24, '#7A8A85');
        });
        if (block.secondary) {
          fittingText(block.secondary, 84, cursorY + cardH - 22, 25, 830, '#627670');
        }
      } else if (block.lipidCells) {
        const cellW = 198;
        block.lipidCells.forEach((cell, idx) => {
          const cx = 80 + idx * (cellW + 16);
          fillRoundedRect(ctx, cx, cursorY + 96, cellW, 118, 20, '#F7F5EF');
          text(cell.abbr, cx + 24, cursorY + 136, 24, '#627670');
          text(cell.value, cx + 24, cursorY + 192, 40, '#16302B');
        });
      } else if (isMed) {
        // Progress bar + clear medication text
        fittingText(block.primary, 80, cursorY + 122, 34, 830, '#16302B');
        fillRoundedRect(ctx, 80, cursorY + 146, 840, 20, 10, '#EFE4CB');
        const fillW = Math.max(24, Math.round(840 * (block.progress || 0)));
        if (block.progress > 0) fillRoundedRect(ctx, 80, cursorY + 146, fillW, 20, 10, '#0F4B3E');
        fittingText(block.secondary, 80, cursorY + 202, 25, 830, '#85652E');
      }

      cursorY += cardH + COVER_CARD_GAP;
    });

    text(`第 ${page.pageNumber} / ${page.pageCount} 张${page.pageCount > 1 ? ' · 后附逐笔明细图片' : ''}`, 56, page.height - 84, 30, '#0F4B3E');
    text(page.footnote, 56, page.height - 38, 26, '#6A7C76');
    return;
  }

  // Detail pages: airy Deep Jade header (section title front-and-center) + horizontal ledger rows
  fillHeroGradient(ctx, 40, 40, 920, 224, 36, '#164F42', '#0A2E26');
  drawCircle(ctx, 880, 92, 92, 'rgba(255,255,255,0.04)');
  drawCircle(ctx, 90, 94, 10, '#3BD1A1');
  text(page.demo ? '糖迹 · 演示明细' : '糖迹 · 逐笔明细', 114, 104, 26, '#8EE3C6');
  const countBadge = `本组 ${page.groupCount} 条`;
  ctx.setFontSize(24);
  const countBadgeW = Math.max(156, ctx.measureText(countBadge).width + 48);
  fillRoundedRect(ctx, 920 - countBadgeW, 70, countBadgeW, 48, 24, 'rgba(255,255,255,0.12)');
  const cbTextW = ctx.measureText(countBadge).width;
  text(countBadge, 920 - countBadgeW + Math.round((countBadgeW - cbTextW) / 2), 103, 24, '#F4D58D');

  fittingText(page.sectionTitle, 80, 176, 50, 820, '#FFFFFF');
  fittingText(`${page.nickname || '我的健康记录'}  ·  ${page.rangeText}`, 80, 228, 26, 840, '#CBE4DC');

  const cardTop = 296;
  const cardPadY = 28;
  const cardHeight = page.rows.length * page.rowHeight + cardPadY * 2;
  fillRoundedRect(ctx, 40, cardTop, 920, cardHeight, 32, '#FFFEFB', '#E6E1D6');

  const pillBgMap = {
    '#19A77E': '#E5F5EE',
    '#E8833A': '#FDF0E2',
    '#4A7DDB': '#EAF0FD',
    '#D6453D': '#FDECEB'
  };

  page.rows.forEach((row, index) => {
    const top = cardTop + cardPadY + index * page.rowHeight;
    const midY = top + Math.round(page.rowHeight / 2);
    const shortDate = row.dateText.length >= 10 ? row.dateText.slice(5) : row.dateText;
    const rowColor = row.statusColor || page.color;

    // Left column: date + time
    text(shortDate, 84, midY - 6, 32, '#16302B');
    const subTime = page.metric === 'bp' && row.periodText ? `${row.timeText} ${row.periodText}` : row.timeText;
    fittingText(subTime, 84, midY + 34, 24, 152, '#7A8A85');

    // Semantic vertical accent bar
    fillRoundedRect(ctx, 250, midY - 34, 8, 68, 4, rowColor);

    // Middle column: clean large reading
    if (row.lines.length === 1) {
      fittingText(row.lines[0], 284, midY + 18, 48, 456, '#16302B');
    } else {
      fittingText(row.lines[0], 284, midY - 8, 34, 616, '#16302B');
      fittingText(row.lines[1], 284, midY + 42, 34, 616, '#41534E');
    }

    // Right column: vertically centered status pill
    if (row.statusLabel && row.lines.length === 1) {
      ctx.setFontSize(26);
      const textW = ctx.measureText(row.statusLabel).width;
      const sw = Math.max(116, textW + 48);
      const sx = 916 - sw;
      const pillBg = pillBgMap[rowColor] || '#EDF6F2';
      fillRoundedRect(ctx, sx, midY - 26, sw, 52, 26, pillBg);
      text(row.statusLabel, sx + Math.round((sw - textW) / 2), midY + 10, 26, rowColor);
    }

    if (index < page.rows.length - 1) {
      ctx.setFillStyle('#ECE8DF');
      ctx.fillRect(84, top + page.rowHeight - 2, 832, 2);
    }
  });

  if (page.medicationText) {
    const medTop = cardTop + cardHeight + 24;
    fillRoundedRect(ctx, 40, medTop, 920, 68, 24, '#FDF9F0', '#E8D8B7');
    drawCircle(ctx, 84, medTop + 34, 8, '#9A6E26');
    fittingText(page.medicationText, 108, medTop + 45, 28, 820, '#6B4D18');
  }
  text(`第 ${page.pageNumber} / ${page.pageCount} 张${page.pageCount > 1 ? ' · 请留意其余图片' : ''}`, 56, page.height - 82, 28, page.color);
  text(page.footnote, 56, page.height - 36, 26, '#6A7C76');
}

module.exports = { buildWeeklyPages, drawWeeklyPage, medicationLine, PAGE_SIZE };
