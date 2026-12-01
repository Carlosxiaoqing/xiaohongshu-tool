// 规则引擎：不依赖任何 AI，纯本地、结果确定。
// 输入一篇笔记 { title, body }，输出带精确位置的命中列表和格式检查结果。

import { AhoCorasick } from './aho-corasick.js';
import { buildView, normalizeTerm, toOriginalRange } from './normalize.js';

export const LEVELS = ['high', 'medium', 'low'];
export const LEVEL_LABEL = { high: '高危', medium: '注意', low: '提示' };
const LEVEL_RANK = { high: 3, medium: 2, low: 1, none: 0 };

const ASCII_ALNUM = /[a-z0-9]/;

export const LIMITS = { title: 20, body: 1000, hashtags: 10 };

/**
 * @param {Array} lexicons 词库数组（每个分类一个对象，格式见 rules/lexicon/README.md）
 * @param {Object} [options]
 * @param {string[]} [options.ignoreTerms] 个人白名单：这些词条（原词）不再报告
 */
export function createEngine(lexicons, options = {}) {
  const ignore = new Set((options.ignoreTerms || []).map((t) => normalizeTerm(t)));
  const rules = [];
  const patterns = [];

  for (const lex of lexicons) {
    const base = {
      category: lex.category,
      categoryName: lex.name,
      level: lex.level || 'medium',
      reason: lex.reason || '',
      suggest: lex.suggest || [],
    };
    for (const raw of lex.entries || []) {
      const entry = typeof raw === 'string' ? { term: raw } : raw;
      const merged = {
        ...base,
        term: entry.term,
        level: entry.level || base.level,
        reason: entry.reason || base.reason,
        suggest: entry.suggest || base.suggest,
        fixable: entry.fixable ?? lex.fixable ?? true,
      };
      if (ignore.has(normalizeTerm(entry.term))) continue;
      const forms = [{ form: entry.term, isVariant: false }].concat(
        (entry.variants || []).map((v) => ({ form: v, isVariant: true })),
      );
      for (const { form, isVariant } of forms) {
        const strictForm = normalizeTerm(form);
        const compactForm = normalizeTerm(form, { compact: true });
        rules.push({
          ...merged,
          matched: form,
          isVariant,
          strictForm,
          // 只有不含符号、长度≥2 的词才做“去符号”匹配，避免“100%”退化成“100”这类误报
          compactForm: compactForm === strictForm && compactForm.length >= 2 ? compactForm : '',
          exceptNext: entry.exceptNext ? new RegExp(`^${entry.exceptNext}`, 'u') : null,
          exceptPrev: entry.exceptPrev ? new RegExp(`${entry.exceptPrev}$`, 'u') : null,
          except: {
            strict: (entry.except || []).map((e) => normalizeTerm(e)),
            compact: (entry.except || []).map((e) => normalizeTerm(e, { compact: true })),
          },
        });
      }
    }
    for (const p of lex.patterns || []) {
      patterns.push({
        ...base,
        id: p.id,
        term: p.label || p.id,
        level: p.level || base.level,
        reason: p.reason || base.reason,
        suggest: p.suggest || base.suggest,
        fixable: p.fixable ?? lex.fixable ?? true,
        re: new RegExp(p.regex, 'gu' + (p.flags || '')),
        compact: !!p.compact,
        except: (p.except || []).map((e) => new RegExp(e, 'u')),
      });
    }
  }

  const acStrict = new AhoCorasick(rules.map((r) => r.strictForm));
  const acCompact = new AhoCorasick(rules.map((r) => r.compactForm));

  function boundaryOk(form, text, start, end) {
    if (ASCII_ALNUM.test(form[0]) && start > 0 && ASCII_ALNUM.test(text[start - 1])) return false;
    if (ASCII_ALNUM.test(form[form.length - 1]) && end < text.length && ASCII_ALNUM.test(text[end])) return false;
    return true;
  }

  // 紧跟在命中前/后的字符满足条件时排除（例如“第一”后面跟量词“次/套/款”是序数用法）
  function contextExcepted(rule, text, start, end) {
    if (rule.exceptNext && rule.exceptNext.test(text.slice(end, end + 1))) return true;
    if (rule.exceptPrev && rule.exceptPrev.test(text.slice(Math.max(0, start - 1), start))) return true;
    return false;
  }

  function excepted(form, exceptions, text, start) {
    for (const exc of exceptions) {
      let k = exc.indexOf(form);
      while (k !== -1) {
        const s = start - k;
        if (s >= 0 && text.startsWith(exc, s)) return true;
        k = exc.indexOf(form, k + 1);
      }
    }
    return false;
  }

  function makeHit(field, original, rule, range, variantType) {
    return {
      field,
      category: rule.category,
      categoryName: rule.categoryName,
      level: rule.level,
      term: rule.term,
      matched: rule.matched,
      text: original.slice(range.start, range.end),
      start: range.start,
      end: range.end,
      fixable: rule.fixable, // false = 题材信号，改措辞解决不了
      variantType, // null | 'homophone'(谐音/拼音/缩写) | 'separator'(插入符号拆字) | 'pattern'(正则)
      reason: rule.reason,
      suggest: rule.suggest,
    };
  }

  function checkField(field, original) {
    const hits = [];
    if (!original) return hits;
    const strict = buildView(original);
    const compact = buildView(original, { compact: true });

    for (const m of acStrict.search(strict.text)) {
      const rule = rules[m.wordIndex];
      if (!boundaryOk(rule.strictForm, strict.text, m.start, m.end)) continue;
      if (excepted(rule.strictForm, rule.except.strict, strict.text, m.start)) continue;
      if (contextExcepted(rule, strict.text, m.start, m.end)) continue;
      const range = toOriginalRange(strict, m.start, m.end);
      hits.push(makeHit(field, original, rule, range, rule.isVariant ? 'homophone' : null));
    }

    for (const m of acCompact.search(compact.text)) {
      const rule = rules[m.wordIndex];
      if (!rule.compactForm) continue;
      if (!boundaryOk(rule.compactForm, compact.text, m.start, m.end)) continue;
      if (excepted(rule.compactForm, rule.except.compact, compact.text, m.start)) continue;
      if (contextExcepted(rule, compact.text, m.start, m.end)) continue;
      const range = toOriginalRange(compact, m.start, m.end);
      const spanned = normalizeTerm(original.slice(range.start, range.end));
      if (spanned === rule.strictForm) continue; // 与 strict 命中重复
      hits.push(makeHit(field, original, rule, range, 'separator'));
    }

    for (const p of patterns) {
      const views = p.compact ? [strict, compact] : [strict];
      for (const view of views) {
        for (const m of view.text.matchAll(p.re)) {
          if (!m[0]) continue;
          if (p.except.some((re) => re.test(m[0]))) continue;
          const range = toOriginalRange(view, m.index, m.index + m[0].length);
          hits.push(makeHit(field, original, p, range, 'pattern'));
        }
      }
    }

    return resolveOverlaps(hits).map((h) => ({ ...h, ...position(original, h.start), context: context(original, h) }));
  }

  function checkFormat(note) {
    const issues = [];
    const titleLen = Array.from(note.title || '').length;
    const bodyLen = Array.from(note.body || '').length;
    const tags = (note.body || '').match(/#[^\s#]+/gu) || [];
    if (!titleLen) issues.push({ level: 'low', field: 'title', message: '没有标题：有标题的笔记更容易获得推荐' });
    if (titleLen > LIMITS.title)
      issues.push({ level: 'high', field: 'title', message: `标题 ${titleLen} 字，超过 ${LIMITS.title} 字上限，无法发布` });
    if (bodyLen > LIMITS.body)
      issues.push({ level: 'high', field: 'body', message: `正文 ${bodyLen} 字，超过 ${LIMITS.body} 字上限，无法发布` });
    if (tags.length > LIMITS.hashtags)
      issues.push({ level: 'low', field: 'body', message: `话题标签 ${tags.length} 个，过多的标签可能被视为蹭流量` });
    return { issues, stats: { titleLength: titleLen, bodyLength: bodyLen, hashtags: tags.length } };
  }

  /**
   * 检测一篇笔记
   * @param {{title?: string, body?: string}} note
   */
  function check(note) {
    const hits = [...checkField('title', note.title || ''), ...checkField('body', note.body || '')].map((h, i) => ({
      id: `R${i + 1}`,
      ...h,
    }));
    const format = checkFormat(note);
    const counts = { high: 0, medium: 0, low: 0 };
    const byCategory = {};
    for (const h of hits) {
      counts[h.level]++;
      byCategory[h.categoryName] = (byCategory[h.categoryName] || 0) + 1;
    }
    for (const f of format.issues) counts[f.level]++;
    const risk = counts.high ? 'high' : counts.medium ? 'medium' : counts.low ? 'low' : 'none';
    return { summary: { risk, counts, byCategory }, hits, format: format.issues, stats: format.stats };
  }

  return { check, ruleCount: rules.length, patternCount: patterns.length };
}

// 同一分类里，被更长命中完全包含的短命中去掉（例如“全网最低”包含“最低”）；
// 不同分类的命中保留，因为它们代表不同的风险原因。
function resolveOverlaps(hits) {
  const sorted = hits.slice().sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept = [];
  for (const h of sorted) {
    const covered = kept.some(
      (k) =>
        k.start <= h.start &&
        h.end <= k.end &&
        (k.category === h.category || (k.term === h.term && k.start === h.start && k.end === h.end)),
    );
    if (!covered) kept.push(h);
  }
  return kept;
}

function position(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const col = Array.from(before.slice(before.lastIndexOf('\n') + 1)).length + 1;
  return { line, col };
}

function context(text, hit, radius = 12) {
  const pre = text.slice(Math.max(0, hit.start - radius), hit.start).replace(/\n/g, '⏎');
  const post = text.slice(hit.end, hit.end + radius).replace(/\n/g, '⏎');
  return `${hit.start > radius ? '…' : ''}${pre}【${hit.text}】${post}${hit.end + radius < text.length ? '…' : ''}`;
}

export function riskRank(level) {
  return LEVEL_RANK[level] ?? 0;
}

/**
 * 按命中的第一个替换建议自动修改（“一键替换”）。建议为空字符串表示删除。
 * 没有建议的命中保持原样，留给人工或 AI 处理。
 */
export function applySuggestions(note, hits) {
  const out = { ...note };
  for (const field of ['title', 'body']) {
    let text = note[field] || '';
    const fieldHits = hits
      .filter((h) => h.field === field && h.suggest && h.suggest.length)
      .sort((a, b) => b.start - a.start);
    let lastStart = Infinity;
    for (const h of fieldHits) {
      if (h.end > lastStart) continue; // 跳过重叠
      text = text.slice(0, h.start) + h.suggest[0] + text.slice(h.end);
      lastStart = h.start;
    }
    out[field] = text;
  }
  return out;
}
