#!/usr/bin/env node
// 规则检测命令行
//   node rules/cli.js note.txt                 检测文件（第一行标题，其余正文）
//   node rules/cli.js --title "标题" --body "正文"
//   cat note.txt | node rules/cli.js
// 选项：
//   --json           输出 JSON（给程序 / AI 使用）
//   --fix            按第一个替换建议自动修改，输出修改后的文本
//   --no-title       整个文件都当作正文
//   --personal FILE  加载个人词库（默认 ./personal.json，存在才加载）
import { parseArgs } from 'node:util';
import { loadEngine } from './load.js';
import { formatReport } from './report.js';
import { applySuggestions } from './engine.js';
import { readNote, readStdin, parseNoteText } from './note-io.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    title: { type: 'string' },
    body: { type: 'string' },
    json: { type: 'boolean', default: false },
    fix: { type: 'boolean', default: false },
    'no-title': { type: 'boolean', default: false },
    personal: { type: 'string', default: 'personal.json' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log('用法：node rules/cli.js [笔记文件] [--title 标题 --body 正文] [--json] [--fix] [--no-title] [--personal 个人词库.json]');
  process.exit(0);
}

const hasTitle = !values['no-title'];
let note;
if (values.title !== undefined || values.body !== undefined) {
  note = { title: values.title || '', body: values.body || '' };
} else if (positionals[0]) {
  note = readNote(positionals[0], { hasTitle });
} else {
  note = parseNoteText(readStdin(), { hasTitle });
}

const engine = loadEngine({ personal: values.personal });
const result = engine.check(note);

if (values.fix) {
  const fixed = applySuggestions(note, result.hits);
  if (values.json) console.log(JSON.stringify({ fixed, recheck: engine.check(fixed) }, null, 2));
  else console.log(`${fixed.title}\n\n${fixed.body}`);
} else if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(formatReport(note, result, { color: process.stdout.isTTY }));
}

process.exitCode = result.summary.risk === 'high' ? 2 : 0;
