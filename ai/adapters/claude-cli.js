// 通过本机的 Claude Code 命令行（claude -p）调用 Claude。
// 使用本机 Claude Code 的登录状态（Claude 订阅账号），不需要 API Key。
// 只适合自己本地测试使用；不能用来给别人提供服务。
import { spawn } from 'node:child_process';

export function createClaudeCli({ model, bin = 'claude', timeoutMs = 300_000 } = {}) {
  return {
    name: `Claude CLI${model ? ` (${model})` : ''}`,
    complete({ system, user }) {
      const args = ['-p', '--output-format', 'text', '--tools', '', '--no-session-persistence', '--system-prompt', system];
      if (model) args.push('--model', model);
      return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          reject(new Error(`Claude CLI 超过 ${timeoutMs / 1000} 秒没有返回`));
        }, timeoutMs);
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('error', (e) => {
          clearTimeout(timer);
          reject(new Error(`无法启动 ${bin}：${e.message}（是否已安装并登录 Claude Code？）`));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(out);
          else reject(new Error(`Claude CLI 退出码 ${code}：${err || out}`));
        });
        child.stdin.end(user);
      });
    },
  };
}
