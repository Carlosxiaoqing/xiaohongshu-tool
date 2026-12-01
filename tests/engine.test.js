// 规则引擎单元测试：node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEngine } from '../rules/load.js';
import { createEngine, applySuggestions } from '../rules/engine.js';
import { buildView, normalizeTerm } from '../rules/normalize.js';
import { AhoCorasick } from '../rules/aho-corasick.js';

const engine = loadEngine({ personal: null });
const terms = (body, title = '') => engine.check({ title, body }).hits.map((h) => h.term);

test('AC 自动机找到所有重叠匹配', () => {
  const ac = new AhoCorasick(['he', 'she', 'his', 'hers']);
  const found = ac.search('ushers').map((m) => ac.words[m.wordIndex]).sort();
  assert.deepEqual(found, ['he', 'hers', 'she']);
});

test('归一化：全角、大小写、繁体', () => {
  assert.equal(normalizeTerm('ＶＸ'), 'vx');
  assert.equal(normalizeTerm('絕對'), '绝对');
  assert.equal(normalizeTerm('微 信', { compact: true }), '微信');
});

test('归一化后的位置能准确映射回原文', () => {
  const original = '加我 Ｖ.Ｘ 哦';
  const view = buildView(original, { compact: true });
  const i = view.text.indexOf('vx');
  assert.equal(original.slice(view.starts[i], view.ends[i + 1]), 'Ｖ.Ｘ');
});

test('位置正确（含 emoji 等代理对字符）', () => {
  const note = { title: '', body: '😀😀今天说个最好用的' };
  const hit = engine.check(note).hits.find((h) => h.term === '最好用');
  assert.equal(note.body.slice(hit.start, hit.end), '最好用');
  assert.equal(hit.col, 7);
});

test('极限词与例外', () => {
  assert.ok(terms('这是最好用的面霜').includes('最好用'));
  assert.ok(!terms('第一次用这个牌子').includes('第一'));
  assert.ok(terms('销量第一的面霜').includes('销量第一'));
  assert.ok(!terms('敏感肌最好先做皮试').includes('最好'));
  assert.ok(!terms('面料是100%纯棉的').includes('100%'));
  assert.ok(terms('100%有效').includes('100%'));
});

test('导流：拆字、谐音、全角变体', () => {
  assert.ok(terms('有问题加 微-信 问我').includes('微信'));
  assert.ok(terms('找我拿薇信').includes('微信'));
  assert.ok(terms('ＶＸ联系').includes('微信'));
  assert.ok(terms('私我拿资料').includes('私信我'));
});

test('英文缩写要求词边界，避免 1TB 被当成淘宝', () => {
  assert.ok(!terms('买了个1TB的硬盘').includes('淘宝'));
  assert.ok(terms('tb搜同款').includes('淘宝'));
  assert.ok(!terms('new xbox').includes('微信'));
});

test('正则模式：手机号（含空格拆分）、收益承诺、减重数字', () => {
  assert.ok(terms('电话 138 1234 5678').includes('手机号'));
  assert.ok(terms('宝妈在家月入3万').includes('收益承诺'));
  assert.ok(terms('一个月瘦了10斤').includes('瘦X斤'));
  assert.ok(!terms('订单号 12345678901234').includes('手机号'));
});

test('同分类被包含的短命中会被合并', () => {
  const t = terms('私信我');
  assert.ok(t.includes('私信我'));
  assert.ok(!t.includes('私信'));
});

test('格式检查：标题超过 20 字', () => {
  const r = engine.check({ title: '这'.repeat(21), body: '正文' });
  assert.ok(r.format.some((f) => f.field === 'title' && f.level === 'high'));
});

test('个人白名单与个人词库', () => {
  const e = createEngine(
    [
      { category: 'a', name: 'A', level: 'high', entries: ['最好'] },
      { category: 'p', name: '个人', level: 'high', entries: ['神仙水'] },
    ],
    { ignoreTerms: ['最好'] },
  );
  const r = e.check({ body: '最好的神仙水' });
  assert.deepEqual(r.hits.map((h) => h.term), ['神仙水']);
});

test('一键替换按第一个建议修改', () => {
  const note = { title: '', body: '这是最好用的，私我拿' };
  const fixed = applySuggestions(note, engine.check(note).hits);
  assert.equal(fixed.body, '这是超好用的，拿');
});

test('干净的笔记没有中高风险', () => {
  const r = engine.check({
    title: '秋冬通勤穿搭分享',
    body: '最近天气转凉，分享几套我自己常穿的通勤搭配。第一套是燕麦色针织开衫配直筒裤，舒服又显干净。',
  });
  assert.equal(r.summary.counts.high + r.summary.counts.medium, 0);
});
