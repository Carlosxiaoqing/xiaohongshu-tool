#!/usr/bin/env node
// 规则 + AI 完整审核
//   node ai/cli.js note.txt                       默认用本机 Claude Code（无需 API Key）
//   node ai/cli.js note.txt --adapter openai      用 OpenAI 兼容接口（DeepSeek/通义/Kimi 等）
//   node ai/cli.js note.txt --print-prompt review 只打印审核 prompt，可以复制到任意 AI 聊天窗口手动测试
// 选项：
//   --model NAME      指定模型
//   --retries N       改写最多尝试次数（默认 3）
//   --json            输出完整 JSON
//   --out FILE        同时把完整 JSON 结果保存到文件
//   --no-title        整个文件当作正文
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { loadEngine } from '../rules/load.js';
import { readNote, readStdin, parseNoteText } from '../rules/note-io.js';
import { markText } from '../rules/report.js';
import { LEVEL_LABEL } from '../rules/engine.js';
import { createModel } from './adapters/index.js';
import { runPipeline, renderReviewPrompt } from './pipeline.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    adapter: { type: 'string', default: 'claude-cli' },
    model: { type: 'string' },
    retries: { type: 'string', default: '3' },
    json: { type: 'boolean', default: false },
    out: { type: 'string' },
    'print-prompt': { type: 'string' },
    'no-title': { type: 'boolean', default: false },
    personal: { type: 'string', default: 'personal.json' },
  },
});

const hasTitle = !values['no-title'];
const note = positionals[0] ? readNote(positionals[0], { hasTitle }) : parseNoteText(readStdin(), { hasTitle });
const engine = loadEngine({ personal: values.personal });

if (values['print-prompt']) {
  const p = renderReviewPrompt(note, engine.check(note).hits);
  console.log(`【系统提示词】\n${p.system}\n\n【用户消息】\n${p.user}`);
  process.exit(0);
}

const model = createModel(values.adapter, values.model ? { model: values.model } : {});
const result = await runPipeline(note, {
  engine,
  model,
  maxRewrites: Number(values.retries),
  onStep: (_, label) => process.stderr.write(`${label}…\n`),
});

if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2));
if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(formatPipelineReport(result));
}

function formatPipelineReport(r) {
  const ICON = { high: '🔴', medium: '🟡', low: '🔵' };
  const F = { title: '标题', body: '正文' };
  const L = [];
  const confirmed = r.review.ruleResults.filter((h) => h.verdict === 'confirm');
  const fps = r.review.ruleResults.filter((h) => h.verdict === 'false_positive');

  L.push('═════════ 审核结论 ═════════');
  if (r.review.overall.summary) L.push(r.review.overall.summary);
  L.push(`规则命中 ${r.rules.hits.length} 处（AI 确认 ${confirmed.length} · 判为误报 ${fps.length}）· AI 补充语义风险 ${r.review.semantic.length} 处`);

  const allMarks = [...confirmed, ...r.review.semantic.filter((s) => s.located)];
  for (const field of ['title', 'body']) {
    if (!r.note[field]) continue;
    L.push('', `—— 原${F[field]}（标记后）——`, markText(r.note[field], allMarks.filter((h) => h.field === field)));
  }

  if (r.issues.length) {
    L.push('', '—— 需要修改的问题 ——');
    for (const i of r.issues) {
      L.push(`${i.id} ${ICON[i.level]}${LEVEL_LABEL[i.level]} ${F[i.field]} 「${i.text}」 ${i.category}`);
      L.push(`    ${i.reason}`);
    }
  }
  if (fps.length) {
    L.push('', '—— AI 判为误报（不修改）——');
    for (const h of fps) L.push(`${h.id} 「${h.text}」 ${h.verdictReason}`);
  }
  const unlocated = r.review.semantic.filter((s) => !s.located);
  if (unlocated.length) L.push('', `⚠️ 有 ${unlocated.length} 处 AI 引用的原文没能在笔记中定位到：` + unlocated.map((s) => `「${s.text}」`).join('、'));

  if (r.rewrite) {
    L.push('', '═════════ 合规改写 ═════════', r.rewrite.title, '', r.rewrite.body);
    if (r.rewrite.changes.length) {
      L.push('', '—— 修改明细 ——');
      for (const c of r.rewrite.changes) {
        L.push(`· ${F[c.field] || ''} 「${c.before}」 → ${c.after ? `「${c.after}」` : '（删除）'}  ${c.reason || ''}`);
      }
    }
    L.push('', '—— 规则复查 ——');
    if (r.passed) L.push(`✅ 改写后未发现中高风险（共改写 ${r.attempts} 次）`);
    else {
      L.push(`⚠️ 改写 ${r.attempts} 次后仍有问题，需要人工处理：`);
      for (const h of r.remaining) L.push(`  ${ICON[h.level]} ${F[h.field]} 「${h.text}」 ${h.categoryName}`);
      for (const f of r.formatIssues || []) L.push(`  🔴 ${f.message}`);
    }
  } else {
    L.push('', '✅ 没有需要修改的问题');
  }
  L.push('', `耗时 ${(r.elapsedMs / 1000).toFixed(1)} 秒`);
  return L.join('\n');
}
