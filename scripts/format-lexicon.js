#!/usr/bin/env node
// 格式化词库：每个词条一行，便于阅读和 diff。用法：node scripts/format-lexicon.js
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'rules', 'lexicon');
const one = (v) => JSON.stringify(v).replace(/([:,])(?=["\[{])/g, '$1 ').replace(/^\{/, '{ ').replace(/\}$/, ' }');

for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const d = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const lines = ['{'];
  const keys = Object.keys(d);
  keys.forEach((k, i) => {
    const comma = i < keys.length - 1 ? ',' : '';
    if ((k === 'entries' || k === 'patterns') && Array.isArray(d[k])) {
      lines.push(`  ${JSON.stringify(k)}: [`);
      d[k].forEach((e, j) => lines.push(`    ${one(e)}${j < d[k].length - 1 ? ',' : ''}`));
      lines.push(`  ]${comma}`);
    } else {
      lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(d[k])}${comma}`);
    }
  });
  lines.push('}');
  writeFileSync(join(dir, f), lines.join('\n') + '\n');
}
console.log('词库已格式化');
