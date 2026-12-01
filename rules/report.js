// 把检测结果格式化成人能读的文本报告（命令行使用）
import { LEVEL_LABEL } from './engine.js';

const ICON = { high: '🔴', medium: '🟡', low: '🔵' };
const RISK_LABEL = { high: '🔴 高风险', medium: '🟡 中风险', low: '🔵 低风险', none: '🟢 未发现风险' };
const FIELD_LABEL = { title: '标题', body: '正文' };
const VARIANT_LABEL = { homophone: '谐音/缩写变体', separator: '插入符号的拆字变体', pattern: '规则模式' };

const ANSI = { high: '\x1b[41;97m', medium: '\x1b[43;30m', low: '\x1b[44;97m', reset: '\x1b[0m', dim: '\x1b[2m' };

// 在原文中把命中部分标出来
export function markText(text, hits, { color = false } = {}) {
  // 重叠的命中合并成一段，颜色取其中最高的风险等级
  const rank = { high: 3, medium: 2, low: 1 };
  const spans = [];
  for (const h of hits.slice().sort((a, b) => a.start - b.start)) {
    const last = spans[spans.length - 1];
    if (last && h.start < last.end) {
      last.end = Math.max(last.end, h.end);
      if (rank[h.level] > rank[last.level]) last.level = h.level;
    } else {
      spans.push({ start: h.start, end: h.end, level: h.level });
    }
  }
  let out = '';
  let pos = 0;
  for (const s of spans) {
    out += text.slice(pos, s.start);
    const seg = text.slice(s.start, s.end);
    out += color ? `${ANSI[s.level]}${seg}${ANSI.reset}` : `【${seg}】`;
    pos = s.end;
  }
  return out + text.slice(pos);
}

export function formatReport(note, result, { color = false } = {}) {
  const { summary, hits, format, stats } = result;
  const lines = [];
  const c = summary.counts;
  lines.push(`风险等级：${RISK_LABEL[summary.risk]}    高危 ${c.high} · 注意 ${c.medium} · 提示 ${c.low}`);
  lines.push(`字数：标题 ${stats.titleLength}/20 · 正文 ${stats.bodyLength}/1000 · 话题 ${stats.hashtags} 个`);
  if (Object.keys(summary.byCategory).length) {
    lines.push('分类：' + Object.entries(summary.byCategory).map(([k, v]) => `${k} ${v}`).join(' · '));
  }

  for (const field of ['title', 'body']) {
    if (!note[field]) continue;
    lines.push('', `—— ${FIELD_LABEL[field]}（标记后）——`);
    lines.push(markText(note[field], hits.filter((h) => h.field === field), { color }));
  }

  if (hits.length) {
    lines.push('', '—— 问题明细 ——');
    for (const h of hits) {
      const variant = h.variantType ? `（${VARIANT_LABEL[h.variantType]}，对应「${h.term}」）` : '';
      lines.push(
        `${h.id} ${ICON[h.level]}${LEVEL_LABEL[h.level]} ${FIELD_LABEL[h.field]} 第${h.line}行第${h.col}列 「${h.text}」 ${h.categoryName}${variant}`,
      );
      lines.push(`    原因：${h.reason}`);
      const sug = (h.suggest || []).map((s) => (s === '' ? '删除' : s));
      if (sug.length) lines.push(`    建议：${sug.join(' / ')}`);
      lines.push(`    上下文：${h.context}`);
    }
  }

  if (format.length) {
    lines.push('', '—— 格式检查 ——');
    for (const f of format) lines.push(`${ICON[f.level]}${LEVEL_LABEL[f.level]} ${f.message}`);
  }
  return lines.join('\n');
}
