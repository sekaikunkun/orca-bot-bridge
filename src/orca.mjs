import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';

export function cli(binary) {
  return (...args) => new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Orca CLI request failed'));
    const env = {...process.env};
    delete env.WECOM_SECRET;
    delete env.WECOM_BOT_ID;
    execFile(binary, [...args, '--json'], {timeout:30000, maxBuffer:4194304, env},
      (error, stdout) => {
        try {
          const {ok, result} = JSON.parse(stdout);
          const pending = args[0] === 'agent' && args[1] === 'wait' &&
            error?.code === 2 && result?.status === 'timed_out';
          if (!ok || !result || (error && !pending)) return fail();
          resolve(result);
        } catch { fail(); }
      });
  });
}

async function ask(call, session, text) {
  const target = 'orca_session_id:' + session;
  const prompt = '[WeCom ' + randomUUID() + ']\n' + text;
  const {status, receipt} = await call('agent','send',target,prompt);
  const id = receipt?.requestId;
  if (status !== 'accepted' || !id || receipt.orcaSessionId !== session)
    throw new Error('Invalid receipt');
  const end = Date.now() + 900000;
  while (Date.now() < end) {
    const r = await call('agent','wait',id,'--timeout','10');
    if (r.requestId !== id || r.orcaSessionId !== session) break;
    if (r.status === 'timed_out') continue;
    if (r.status !== 'done' || r.turn !== 'own' || r.outcome !== 'success') break;
    const record = await call('agent','read',target,'--limit','100');
    if (record.orcaSessionId !== session || record.state === 'working') break;
    const messages = record.entries.filter(m => m.kind === 'message');
    const last = messages.at(-1);
    if (messages.findLast(m => m.role === 'user')?.text !== prompt ||
        last?.role !== 'assistant' || !last.text?.trim() || last.text.trim() === 'NO_REPLY') break;
    return last.text.trim();
  }
  throw new Error('Unconfirmed reply');
}

export async function dispatch(call, route, text) {
  const input = text.trim().replace(/^@\S+\s+/u,'').trim();
  const jobs = route.jobs ?? {};
  if (input === '/help') return [
    '/status <任务名>', route.allowRun && '/run <任务名>',
    '任务列表：' + (Object.keys(jobs).join(', ') || '空'),
    route.session && '可直接发送文字与助手对话'
  ].filter(Boolean).join('\n');
  const command = /^\/(status|run)\s+([\w-]+)$/.exec(input);
  if (command && Object.hasOwn(jobs,command[2])) {
    const id = jobs[command[2]];
    if (command[1] === 'run') {
      if (route.allowRun !== true) return '未开放启动权限。';
      const result = await call('automations','run',id);
      const run = result.run ?? result;
      if (['failed','cancelled','canceled'].includes(run.status)) return '任务启动失败。';
      return '已提交任务 ' + command[2] + '，请用 /status 查询。';
    }
    const {runs} = await call('automations','runs','--id',id,'--limit','1');
    const run = runs.find(item => item.automationId === id);
    if (!run) return '暂无运行记录。';
    return command[2] + ' · ' + (/^[a-zA-Z_-]+$/.test(run.status ?? '') ? run.status : '未知状态');
  }
  if (!route.session || !input || input.startsWith('/')) return '请输入 /help 查看可用命令。';
  return ask(call, route.session, text);
}
