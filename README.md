# 小红书笔记合规检测

发布前检查小红书笔记里的违规词和限流风险，标出具体位置并给出修改建议，还能一键生成合规改写。

核心是两层检测：

| | 规则引擎 `rules/` | AI 审核 `ai/` |
|---|---|---|
| 负责 | 明确的违禁词、拆字/谐音/繁体变体、手机号等 | 复核误报、发现隐性表达、合规改写 |
| 特点 | 本地运行、毫秒级、结果稳定、免费 | 能理解语境，规则写不出来的也能发现 |
| 依赖 | 无 | 任意大模型（通过 adapter 接入） |

## 流程

```
原文
 ├─ ① 规则检测：词库 + 正则，精确定位到字
 ├─ ② AI 复核：先判断题材风险（整篇定性），再判断规则命中是否误报，并补充语义风险（隐性导流、夸大功效、制造焦虑…）
 ├─ ③ AI 改写：只改有问题的地方，保留原文语气
 └─ ④ 规则复查：改写结果再过一遍规则，不通过就带着问题让 AI 重改（最多 3 次）
```

## 两种风险

- **措辞风险**：具体的词句有问题，例如极限词、导流、功效宣称。可以通过改写解决。
- **题材风险**：整篇的主题属于平台限流范围，例如境外 AI 服务开通教程、外区账号、翻墙、账号买卖。这类笔记往往**没有违规通知，只是没有浏览量**，改措辞解决不了。工具会单独提示，由你决定是否换题材。

用谐音或符号替代敏感词（例如“漂亮国”、用“🔪”代替美元）会被识别为刻意规避审核。工具会把它们改回正常写法，绝不会帮你换成新的暗语。

## 使用

需要 Node.js 18 及以上版本，不需要安装任何依赖。

**只用规则检测（不需要 AI）：**

```bash
node rules/cli.js examples/beauty.txt
```

笔记文件的格式：第一行是标题，后面是正文。也可以直接传入：

```bash
node rules/cli.js --title "标题" --body "正文"
```

加 `--json` 输出 JSON，加 `--fix` 按建议自动替换。

**规则 + AI 完整审核：**

```bash
node ai/cli.js examples/beauty.txt
```

默认通过本机的 Claude Code（`claude -p`）调用 Claude，用的是 Claude Code 的登录账号，**不需要 API Key**。

**切换成其他模型**（DeepSeek、通义千问、Kimi 等提供 OpenAI 兼容接口的模型）：

```bash
AI_BASE_URL=https://api.deepseek.com/v1 AI_API_KEY=你的key AI_MODEL=deepseek-chat node ai/cli.js examples/beauty.txt --adapter openai
```

**只要 prompt**（复制到任意 AI 聊天窗口手动测试）：

```bash
node ai/cli.js examples/beauty.txt --print-prompt review
```

## 目录

```
rules/                 规则引擎（不依赖 AI）
  engine.js            检测逻辑：匹配、例外、去重、定位、格式检查
  normalize.js         归一化：全角/大小写/繁体，去符号识别拆字变体
  aho-corasick.js      多模式匹配
  lexicon/*.json       分类词库（格式见 rules/lexicon/README.md）
  cli.js               命令行
ai/                    AI 审核（与模型无关）
  prompts/review.md    审核 prompt
  prompts/rewrite.md   改写 prompt
  pipeline.js          流程编排、输出解析与校验
  adapters/            模型接入：claude-cli、openai（兼容接口）
  cli.js               命令行
tests/
  *.test.js            单元测试：npm test
  eval.js              回测：npm run eval
  cases/               回测用例（真实限流案例放在 cases/real/）
examples/              样例笔记和 AI 审核结果
personal.example.json  个人词库示例（复制为 personal.json 后自动加载）
```

## 让效果越来越好

1. **回测**：把真实被限流、违规的笔记放到 `tests/cases/real/`（格式见 `tests/eval.js` 开头的说明），运行 `npm run eval`，就能看到检出率和误报率。
2. **补词库**：AI 发现的固定说法（例如“懂的都懂”“同名可搜”）加进 `rules/lexicon/`，规则下次就能直接拦截。改完运行 `node scripts/format-lexicon.js` 整理格式。
3. **个人词库**：把 `personal.example.json` 复制为 `personal.json`，记录自己踩过的坑。用 `ignore` 把不想看到的提示加入白名单。

## 局限

- 小红书没有公开违禁词表。本词库基于《广告法》等法规、平台公开规范和常见经验整理，无法保证和平台内部的标准完全一致。
- 限流不只和用词有关，图片、账号状态、发布频率等也会影响，本工具只覆盖文字部分。
- 涉政等其他敏感内容不在本词库范围内。
