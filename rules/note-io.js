// 读取笔记：支持 .json（{ "title": "", "body": "" }）或纯文本（第一行是标题，其余是正文）
import { readFileSync } from 'node:fs';

export function parseNoteText(raw, { hasTitle = true } = {}) {
  const text = raw.replace(/\r\n/g, '\n').replace(/^﻿/, '');
  if (!hasTitle) return { title: '', body: text.trim() };
  const lines = text.split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  const first = (lines.shift() || '').replace(/^(标题[:：]|#\s+)/, '').trim();
  return { title: first, body: lines.join('\n').trim() };
}

export function readNote(path, opts) {
  const raw = readFileSync(path, 'utf8');
  if (path.endsWith('.json')) {
    const obj = JSON.parse(raw);
    return { title: obj.title || '', body: obj.body || '' };
  }
  return parseNoteText(raw, opts);
}

export function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}
