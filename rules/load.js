// Node 环境下加载词库。浏览器版以后可以把 lexicon/*.json 打包成一个文件再传给 createEngine。
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from './engine.js';

const LEXICON_DIR = join(dirname(fileURLToPath(import.meta.url)), 'lexicon');

export function loadLexicons(dir = LEXICON_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8'));
      } catch (e) {
        throw new Error(`词库文件 ${f} 格式错误：${e.message}`);
      }
    });
}

/**
 * @param {Object} [opts]
 * @param {string} [opts.personal] 个人词库文件路径（格式同分类词库，可额外带 ignore 白名单）
 */
export function loadEngine(opts = {}) {
  const lexicons = loadLexicons();
  let ignoreTerms = [];
  if (opts.personal && existsSync(opts.personal)) {
    const personal = JSON.parse(readFileSync(opts.personal, 'utf8'));
    lexicons.push({ category: 'personal', name: '个人词库', level: 'high', ...personal });
    ignoreTerms = personal.ignore || [];
  }
  return createEngine(lexicons, { ignoreTerms });
}
