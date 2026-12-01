// AI 审核流水线（与具体模型无关）
//
//   ① 规则检测 → ② AI 复核 + 语义检查 → ③ AI 合规改写 → ④ 规则复查（不通过则带着反馈回到 ③）
//
// 模型只需要实现一个接口：
//   { name: string, complete({ system, user }): Promise<string> }
// 见 ai/adapters/。换模型 = 换一个 adapter，prompt 和流程都不用动。

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEVEL_LABEL } from '../rules/engine.js';

const PROMPT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'prompts');
const FIELD_LABEL = { title: '标题', body: '正文' };
const LEVELS = new Set(['high', 'medium', 'low']);
const SEPARATOR = '=====USER=====';

// ---------- prompt 渲染 ----------

export function loadPrompt(name) {
  const raw = readFileSync(join(PROMPT_DIR, `${name}.md`), 'utf8');
  const [system, user] = raw.split(SEPARATOR);
  if (user === undefined) throw new Error(`prompt ${name}.md 缺少 ${SEPARATOR} 分隔行`);
  return { system: system.trim(), user: user.trim() };
}

// 一次性替换所有占位符，避免笔记内容里的 {{xx}} 被二次替换
export function fillTemplate(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (m, key) => (key in vars ? String(vars[key]) : m));
}

export function renderReviewPrompt(note, ruleHits) {
  const hits = ruleHits.map((h) => ({
    id: h.id,
    field: h.field,
    text: h.text,
    rule: h.term,
    category: h.categoryName,
    level: h.level,
    reason: h.reason,
    context: h.context,
  }));
  const p = loadPrompt('review');
  return {
    system: p.system,
    user: fillTemplate(p.user, {
      title: note.title || '（无标题）',
      body: note.body || '',
      rule_hits: hits.length ? hits.map((h) => JSON.stringify(h)).join('\n') : '（规则引擎没有命中）',
    }),
  };
}

function describeTopic(topic) {
  if (!topic || topic.level === 'none' || !topic.level) return '（题材本身没有明显风险）';
  return [
    `题材：${topic.topic}（风险：${LEVEL_LABEL[topic.level] || topic.level}）`,
    `原因：${topic.reason}`,
    topic.fixable ? '' : '注意：这个风险来自题材本身，改措辞无法完全消除。作者就是要分享这个主题，请保留核心信息，按下面的建议降低风险。',
    topic.advice ? `降低风险的建议：${topic.advice}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function renderRewritePrompt(note, issues, falsePositives = [], feedback = '', topic = null) {
  const lines = issues.map((i) => {
    const sug = i.suggest && i.suggest.length ? `；参考改法：${i.suggest.map((s) => (s === '' ? '删除' : s)).join(' / ')}` : '';
    return `- [${i.id}][${LEVEL_LABEL[i.level]}][${FIELD_LABEL[i.field]}] 「${i.text}」 ${i.category}：${i.reason}${sug}`;
  });
  if (falsePositives.length) {
    lines.push('', '以下是疑似误报，不需要修改：');
    for (const h of falsePositives) lines.push(`- [${h.id}][${FIELD_LABEL[h.field]}] 「${h.text}」 ${h.verdictReason || ''}`);
  }
  const p = loadPrompt('rewrite');
  return {
    system: p.system,
    user: fillTemplate(p.user, {
      title: note.title || '（无标题）',
      body: note.body || '',
      issues: lines.join('\n') || '（无）',
      topic: describeTopic(topic),
      feedback,
    }),
  };
}

// ---------- 解析与校验模型输出 ----------

export function extractJson(raw) {
  let text = String(raw).trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('模型输出中没有 JSON 对象');
  return JSON.parse(text.slice(start, end + 1));
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 在原文中定位 AI 引用的片段：先精确查找，再忽略空白查找，最后去另一个字段查找
export function locateQuote(note, field, quote) {
  const fields = field === 'title' ? ['title', 'body'] : ['body', 'title'];
  for (const f of fields) {
    const text = note[f] || '';
    const i = text.indexOf(quote);
    if (i !== -1) return { field: f, start: i, end: i + quote.length };
  }
  const loose = Array.from(quote.replace(/\s+/g, '')).map(escapeRe).join('\\s*');
  if (loose) {
    for (const f of fields) {
      const m = (note[f] || '').match(new RegExp(loose, 'u'));
      if (m) return { field: f, start: m.index, end: m.index + m[0].length };
    }
  }
  return null;
}

export function parseReview(raw, note, ruleHits) {
  const obj = extractJson(raw);
  const verdicts = new Map((obj.rule_reviews || []).map((r) => [r.id, r]));

  const ruleResults = ruleHits.map((h) => {
    const v = verdicts.get(h.id);
    return {
      ...h,
      verdict: v && v.verdict === 'false_positive' ? 'false_positive' : 'confirm',
      verdictReason: v ? v.reason || '' : 'AI 未复核，默认按风险处理',
    };
  });

  const semantic = [];
  for (const s of obj.semantic_risks || []) {
    if (!s || typeof s.quote !== 'string' || !s.quote.trim()) continue;
    const loc = locateQuote(note, s.field, s.quote.trim());
    // 与规则命中重复（AI 引用的片段落在某个规则命中内部）的去掉
    if (loc && ruleHits.some((h) => h.field === loc.field && h.start <= loc.start && loc.end <= h.end)) continue;
    const field = loc ? loc.field : s.field === 'title' ? 'title' : 'body';
    semantic.push({
      id: `S${semantic.length + 1}`,
      field,
      text: loc ? (note[field] || '').slice(loc.start, loc.end) : s.quote.trim(),
      start: loc ? loc.start : null,
      end: loc ? loc.end : null,
      located: !!loc,
      category: s.category || '其他',
      level: LEVELS.has(s.level) ? s.level : 'medium',
      reason: s.reason || '',
      suggest: typeof s.suggestion === 'string' ? [s.suggestion] : [],
    });
  }

  const overall = obj.overall || {};
  const t = obj.topic_risk || {};
  const topicLevel = ['high', 'medium', 'low', 'none'].includes(t.level) ? t.level : 'none';
  const topic = {
    level: topicLevel,
    topic: t.topic || '',
    reason: t.reason || '',
    fixable: topicLevel === 'none' ? true : t.fixable_by_rewording !== false,
    advice: t.advice || '',
  };
  return {
    topic,
    ruleResults,
    semantic,
    overall: {
      risk: ['high', 'medium', 'low', 'none'].includes(overall.risk) ? overall.risk : null,
      summary: overall.summary || '',
    },
  };
}

export function parseRewrite(raw) {
  const obj = extractJson(raw);
  if (typeof obj.title !== 'string' || typeof obj.body !== 'string') {
    throw new Error('改写结果缺少 title 或 body 字段');
  }
  return {
    title: obj.title.trim(),
    body: obj.body.replace(/\r\n/g, '\n').trim(),
    changes: Array.isArray(obj.changes) ? obj.changes : [],
  };
}

// ---------- 流水线 ----------

// 调用模型并解析；输出格式不对时重试一次
async function callAndParse(model, prompt, parse, retries = 1) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const raw = await model.complete(prompt);
    try {
      return { parsed: parse(raw), raw };
    } catch (e) {
      lastErr = new Error(`${e.message}\n模型原始输出：${String(raw).slice(0, 500)}`);
    }
  }
  throw lastErr;
}

function collectIssues(review) {
  const fromRules = review.ruleResults
    .filter((h) => h.verdict === 'confirm')
    .map((h) => ({ id: h.id, field: h.field, text: h.text, level: h.level, category: h.categoryName, reason: h.reason, suggest: h.suggest }));
  return [...fromRules, ...review.semantic];
}

function buildFeedback(rewrite, remaining, formatIssues) {
  const lines = ['', '# 上一版改写的问题', '', '你上一版的改写经过规则复查，仍然存在下面的问题。请在上一版的基础上修正这些问题，其他部分保持不变：', ''];
  for (const h of remaining) lines.push(`- [${FIELD_LABEL[h.field]}] 「${h.text}」 ${h.categoryName}：${h.reason}`);
  for (const f of formatIssues) lines.push(`- ${f.message}`);
  lines.push('', '上一版改写：', '<title>', rewrite.title, '</title>', '<body>', rewrite.body, '</body>');
  return lines.join('\n');
}

/**
 * 完整流程
 * @param {{title:string, body:string}} note
 * @param {Object} opts
 * @param {Object} opts.engine  规则引擎（rules/load.js 的 loadEngine()）
 * @param {Object} opts.model   模型 adapter
 * @param {number} [opts.maxRewrites=3] 改写最多尝试几次
 * @param {Function} [opts.onStep] 进度回调
 */
export async function runPipeline(note, { engine, model, maxRewrites = 3, onStep = () => {} }) {
  const startedAt = Date.now();
  onStep('rules', '① 规则检测');
  const rules = engine.check(note);

  onStep('review', `② AI 复核与语义检查（${model.name}）`);
  const { parsed: review, raw: reviewRaw } = await callAndParse(model, renderReviewPrompt(note, rules.hits), (raw) =>
    parseReview(raw, note, rules.hits),
  );
  const issues = collectIssues(review);
  const falsePositives = review.ruleResults.filter((h) => h.verdict === 'false_positive');
  const formatBlocking = rules.format.filter((f) => f.level === 'high');

  const result = { note, rules, review, issues, rewrite: null, recheck: null, remaining: [], attempts: 0, raw: { review: reviewRaw } };

  if (issues.length || formatBlocking.length) {
    // 被 AI 判为误报的命中，复查时不再算问题，避免无限重写
    const fpKeys = new Set(falsePositives.map((h) => `${h.term}|${h.text}`));
    let feedback = '';
    for (let attempt = 1; attempt <= maxRewrites; attempt++) {
      onStep('rewrite', `③ AI 合规改写（第 ${attempt} 次）`);
      const prompt = renderRewritePrompt(note, issues, falsePositives, feedback, review.topic);
      const { parsed: rewrite, raw } = await callAndParse(model, prompt, parseRewrite);
      onStep('recheck', '④ 规则复查改写结果');
      const recheck = engine.check(rewrite);
      const leftover = recheck.hits.filter((h) => h.level !== 'low' && !fpKeys.has(`${h.term}|${h.text}`));
      // 题材信号词（fixable=false）改措辞消除不了，不参与重写循环，单独报告
      const remaining = leftover.filter((h) => h.fixable !== false);
      result.topicSignals = leftover.filter((h) => h.fixable === false);
      const formatIssues = recheck.format.filter((f) => f.level === 'high');
      Object.assign(result, { rewrite, recheck, remaining, formatIssues, attempts: attempt });
      result.raw[`rewrite${attempt}`] = raw;
      if (!remaining.length && !formatIssues.length) break;
      feedback = buildFeedback(rewrite, remaining, formatIssues);
    }
  }

  result.passed = !result.remaining.length && !(result.formatIssues || []).length;
  result.elapsedMs = Date.now() - startedAt;
  return result;
}
