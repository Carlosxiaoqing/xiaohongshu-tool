// 文本归一化：生成可匹配的“视图”，并保留每个字符到原文位置的映射，
// 这样无论在哪个视图里命中，都能精确定位回原文。
//
// strict 视图：全角转半角(NFKC)、转小写、繁体转简体，保留所有字符
// compact 视图：在 strict 基础上去掉空格、标点、符号、emoji，用于识别“微 信”“v.x”这类拆字变体

import { T2S } from './t2s.js';

// 空白、标点、符号(含 emoji)、控制/格式字符(零宽字符等)、组合符号(变体选择符等)
const SEPARATOR_RE = /^[\p{P}\p{S}\p{Z}\p{Cc}\p{Cf}\p{M}]$/u;

export function isSeparator(ch) {
  return SEPARATOR_RE.test(ch);
}

export function normalizeChar(ch) {
  let out = '';
  for (const c of ch.normalize('NFKC').toLowerCase()) {
    out += T2S[c] || c;
  }
  return out;
}

// 归一化一个独立字符串（用于词库词条本身）
export function normalizeTerm(term, { compact = false } = {}) {
  let out = '';
  for (const ch of term) {
    const n = normalizeChar(ch);
    for (const c of n) {
      if (compact && isSeparator(c)) continue;
      out += c;
    }
  }
  return out;
}

/**
 * 构建视图。
 * 返回 { text, starts, ends }：
 *   text[i] 是归一化后的第 i 个 UTF-16 单元，
 *   starts[i] / ends[i] 是它在原文中对应的 UTF-16 区间。
 */
export function buildView(original, { compact = false } = {}) {
  let text = '';
  const starts = [];
  const ends = [];
  let offset = 0;
  for (const ch of original) {
    const start = offset;
    offset += ch.length;
    const n = normalizeChar(ch);
    for (const c of n) {
      if (compact && isSeparator(c)) continue;
      for (let k = 0; k < c.length; k++) {
        text += c[k];
        starts.push(start);
        ends.push(offset);
      }
    }
  }
  return { text, starts, ends };
}

// 把视图中的 [i, j) 区间映射回原文区间
export function toOriginalRange(view, i, j) {
  return { start: view.starts[i], end: view.ends[j - 1] };
}
