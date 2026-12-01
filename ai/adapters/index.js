// 模型 adapter 注册表。新增一个模型：写一个返回 { name, complete({system, user}) } 的函数，然后加到这里。
import { createClaudeCli } from './claude-cli.js';
import { createOpenAICompatible } from './openai-compatible.js';

export const ADAPTERS = {
  'claude-cli': createClaudeCli,
  openai: createOpenAICompatible,
};

export function createModel(name = 'claude-cli', opts = {}) {
  const factory = ADAPTERS[name];
  if (!factory) throw new Error(`未知的 adapter：${name}，可选：${Object.keys(ADAPTERS).join(', ')}`);
  return factory(opts);
}
