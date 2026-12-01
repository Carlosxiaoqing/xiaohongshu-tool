// OpenAI 兼容接口（/chat/completions）。
// 国内大多数模型都提供这种接口：DeepSeek、通义千问、Kimi、智谱、豆包等，
// 只要配置下面三个环境变量就能切换：
//   AI_BASE_URL  例如 https://api.deepseek.com/v1
//   AI_API_KEY   你的 key
//   AI_MODEL     例如 deepseek-chat
export function createOpenAICompatible({
  baseUrl = process.env.AI_BASE_URL,
  apiKey = process.env.AI_API_KEY,
  model = process.env.AI_MODEL,
  temperature = 0.2,
  timeoutMs = 180_000,
} = {}) {
  if (!baseUrl || !model) throw new Error('请设置环境变量 AI_BASE_URL 和 AI_MODEL（以及 AI_API_KEY）');
  return {
    name: `${model} (OpenAI 兼容接口)`,
    async complete({ system, user }) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model,
          temperature,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`接口返回 ${res.status}：${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },
  };
}
