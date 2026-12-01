// AI 流水线测试：用假模型，不调用任何真实 AI
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEngine } from '../rules/load.js';
import { runPipeline, extractJson, locateQuote, fillTemplate, renderReviewPrompt } from '../ai/pipeline.js';

const engine = loadEngine({ personal: null });

// 按调用顺序依次返回预设回复的假模型
function fakeModel(replies) {
  const calls = [];
  return {
    name: 'fake',
    calls,
    async complete(prompt) {
      calls.push(prompt);
      const r = replies[calls.length - 1];
      return typeof r === 'function' ? r(prompt) : r;
    },
  };
}

test('extractJson 兼容代码块和前后多余文字', () => {
  assert.deepEqual(extractJson('好的：\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('结果 {"a":{"b":2}} 完毕'), { a: { b: 2 } });
});

test('fillTemplate 不会二次替换笔记里的占位符', () => {
  assert.equal(fillTemplate('{{a}}-{{b}}', { a: '{{b}}', b: 'x' }), '{{b}}-x');
});

test('locateQuote：精确、忽略空白、跨字段', () => {
  const note = { title: '好物分享', body: '想要的姐妹\n踢我一下' };
  assert.deepEqual(locateQuote(note, 'body', '踢我'), { field: 'body', start: 6, end: 8 });
  assert.equal(locateQuote(note, 'body', '姐妹踢我').field, 'body');
  assert.equal(locateQuote(note, 'body', '好物').field, 'title');
  assert.equal(locateQuote(note, 'body', '不存在'), null);
});

test('审核 prompt 包含笔记和规则命中', () => {
  const note = { title: '最好用的面霜', body: '加我微信' };
  const p = renderReviewPrompt(note, engine.check(note).hits);
  assert.match(p.user, /最好用的面霜/);
  assert.match(p.user, /"id":"R1"/);
  assert.ok(p.system.length > 0);
});

test('完整流程：复核误报、补充语义风险、改写、复查通过', async () => {
  const note = { title: '第一次用就爱上', body: '这款面霜最好用！想要的姐妹踢我～' };
  const rules = engine.check(note);
  const best = rules.hits.find((h) => h.term === '最好用');
  assert.ok(best);

  const model = fakeModel([
    JSON.stringify({
      rule_reviews: rules.hits.map((h) => ({ id: h.id, verdict: 'confirm', reason: '宣传用语' })),
      semantic_risks: [{ field: 'body', quote: '想要的姐妹踢我', category: '隐性导流', level: 'high', reason: '暗示私下联系', suggestion: '' }],
      overall: { risk: 'high', summary: '有极限词和隐性导流' },
    }),
    // 第一次改写故意留下极限词，触发复查反馈
    JSON.stringify({ title: '第一次用就爱上', body: '这款面霜最好用！', changes: [] }),
    (prompt) => {
      assert.match(prompt.user, /上一版改写的问题/);
      return JSON.stringify({ title: '第一次用就爱上', body: '这款面霜我用着很顺手！', changes: [{ field: 'body', before: '最好用', after: '我用着很顺手', reason: '极限词' }] });
    },
  ]);

  const r = await runPipeline(note, { engine, model });
  assert.equal(r.review.semantic.length, 1);
  assert.equal(r.review.semantic[0].located, true);
  assert.equal(r.attempts, 2);
  assert.equal(r.passed, true);
  assert.equal(r.rewrite.body, '这款面霜我用着很顺手！');
});

test('被 AI 判为误报的命中不会导致反复改写', async () => {
  const note = { title: '', body: '最大的问题是太贵' };
  const rules = engine.check(note);
  const model = fakeModel([
    JSON.stringify({
      rule_reviews: rules.hits.map((h) => ({ id: h.id, verdict: 'false_positive', reason: '描述缺点' })),
      semantic_risks: [],
      overall: { risk: 'none', summary: '' },
    }),
  ]);
  const r = await runPipeline(note, { engine, model });
  assert.equal(r.rewrite, null);
  assert.equal(model.calls.length, 1);
});

test('模型输出格式错误时重试一次', async () => {
  const note = { title: '', body: '今天天气不错' };
  const model = fakeModel(['抱歉我不太明白', '{"rule_reviews":[],"semantic_risks":[],"overall":{"risk":"none","summary":"无风险"}}']);
  const r = await runPipeline(note, { engine, model });
  assert.equal(model.calls.length, 2);
  assert.equal(r.passed, true);
});

test('题材信号词不会触发反复重写，单独报告', async () => {
  const note = { title: '', body: '用漂亮国 Apple ID 订阅 ChatGPT Plus，充了20🔪礼品卡' };
  const rules = engine.check(note);
  const model = fakeModel([
    JSON.stringify({
      topic_risk: { level: 'high', topic: '境外 AI 订阅教程', reason: '限流题材', fixable_by_rewording: false, advice: '换题材' },
      rule_reviews: rules.hits.map((h) => ({ id: h.id, verdict: 'confirm', reason: '' })),
      semantic_risks: [],
      overall: { risk: 'high', summary: '' },
    }),
    JSON.stringify({ title: '', body: '用美国 Apple ID 订阅 ChatGPT Plus，充了20美元礼品卡', changes: [] }),
  ]);
  const r = await runPipeline(note, { engine, model });
  assert.equal(r.review.topic.fixable, false);
  assert.equal(r.attempts, 1);
  assert.equal(r.passed, true);
  assert.ok(r.topicSignals.some((h) => h.term === 'ChatGPT'));
});
