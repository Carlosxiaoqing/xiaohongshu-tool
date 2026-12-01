#!/usr/bin/env node
// 回测：用样例笔记量化规则引擎的效果。
//   node tests/eval.js            汇总 + 未通过的用例
//   node tests/eval.js -v         显示每个用例
//
// 用例放在 tests/cases/ 下（可以有子目录，比如 tests/cases/real/ 放你真实被限流的笔记）：
// {
//   "id": "唯一ID",
//   "label": "violation" | "clean",       // 有问题的笔记 / 正常的笔记
//   "title": "...", "body": "...",
//   "expect": {                           // 可选
//     "mustHit": ["应该被查出的词条或规则名"],
//     "mustNotHit": ["不应该被报的词条"]
//   }
// }
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEngine } from '../rules/load.js';

const CASE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'cases');
const verbose = process.argv.includes('-v');

function listCases(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return listCases(p);
    return f.endsWith('.json') ? [p] : [];
  });
}

const engine = loadEngine({ personal: null });
const stats = { violation: 0, violationCaught: 0, clean: 0, cleanFlagged: 0, terms: 0, termsHit: 0, wrongHits: 0 };
const failures = [];

for (const file of listCases(CASE_DIR).sort()) {
  const c = JSON.parse(readFileSync(file, 'utf8'));
  const r = engine.check({ title: c.title, body: c.body });
  const found = new Set(r.hits.flatMap((h) => [h.term, h.matched].filter(Boolean)));
  const serious = r.hits.filter((h) => h.level !== 'low');
  const problems = [];

  if (c.label === 'violation') {
    stats.violation++;
    if (serious.length) stats.violationCaught++;
    else problems.push('有问题的笔记没有检出任何中高风险');
  } else {
    stats.clean++;
    if (serious.length) {
      stats.cleanFlagged++;
      problems.push('正常笔记被误报：' + serious.map((h) => `「${h.text}」(${h.term})`).join('、'));
    }
  }

  const expect = c.expect || {};
  for (const t of expect.mustHit || []) {
    stats.terms++;
    if (found.has(t)) stats.termsHit++;
    else problems.push(`漏检：${t}`);
  }
  for (const t of expect.mustNotHit || []) {
    if (found.has(t)) {
      stats.wrongHits++;
      problems.push(`误报：${t}`);
    }
  }

  const name = relative(CASE_DIR, file);
  if (problems.length) failures.push({ name, problems });
  if (verbose) {
    console.log(`${problems.length ? '✗' : '✓'} ${name}  风险=${r.summary.risk}  命中=${r.hits.map((h) => h.text).join('、') || '无'}`);
    problems.forEach((p) => console.log('    ' + p));
  }
}

const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-');
console.log('\n====== 回测结果 ======');
console.log(`用例：${stats.violation + stats.clean} 篇（有问题 ${stats.violation} · 正常 ${stats.clean}）`);
console.log(`笔记检出率：${pct(stats.violationCaught, stats.violation)}  (${stats.violationCaught}/${stats.violation})  有问题的笔记里，至少查出一个中高风险的比例`);
console.log(`笔记误报率：${pct(stats.cleanFlagged, stats.clean)}  (${stats.cleanFlagged}/${stats.clean})  正常笔记被报中高风险的比例`);
console.log(`词条召回率：${pct(stats.termsHit, stats.terms)}  (${stats.termsHit}/${stats.terms})  标注的风险点被查出的比例`);
console.log(`指定误报：${stats.wrongHits} 处`);

if (failures.length && !verbose) {
  console.log('\n未通过的用例：');
  for (const f of failures) {
    console.log(`✗ ${f.name}`);
    f.problems.forEach((p) => console.log('    ' + p));
  }
}
process.exitCode = failures.length ? 1 : 0;
