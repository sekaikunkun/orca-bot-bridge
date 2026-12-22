import AiBot from '@wecom/aibot-node-sdk';
import {createHash} from 'node:crypto';
export function request(body, botId) {
  if (!['single','group'].includes(body?.chattype) || body.aibotid !== botId ||
      !body.from?.userid || typeof body.text?.content !== 'string') return;
  // WeCom already addressed this callback by aibotid. Forward the original text, including mentions.
  const text = body.text.content;
  const channel = body.chattype === 'group' ? body.chatid : body.from.userid;
  if (!channel || !body.msgid || !text.trim()) return;
  const scope = body.chattype + '-' + createHash('sha256').update(channel).digest('hex');
  const actor = createHash('sha256').update(scope+'\0'+body.from.userid).digest('hex');
  return {text,id:String(body.msgid),scope,actor};
}

function chunks(text, limit) {
  const parts = [];
  let part = '', size = 0;
  for (const ch of text) {
    const bytes = Buffer.byteLength(ch);
    if (size + bytes > limit) {
      parts.push(part);
      part = '';
      size = 0;
    }
    part += ch;
    size += bytes;
  }
  if (part) parts.push(part);
  return parts;
}

// The socket callback is short-lived. Continue the SAME native turn after
// closing its stream and deliver the result to its original conversation.
const streamBudget = 270_000;
const active = new Map();

export async function handle(client, frame, botId, run) {
  const msg = request(frame.body, botId);
  if (!msg) return;
  const key = msg.scope + ':' + msg.id;
  if (active.has(key)) return active.get(key);
  const work = respond(client, frame, msg, run);
  active.set(key, work);
  try { await work; }
  finally { active.delete(key); }
}

async function respond(client, frame, msg, run) {
  const stream = AiBot.generateReqId('stream');
  const origin = frame.body.chattype === 'group' ? frame.body.chatid : frame.body.from.userid;
  const began = Date.now();
  let updates = 0, settled = false, detached = false;
  let last = '', lastAt = began;
  let queue = Promise.resolve();
  const send = (text, finish) => client.replyStream(frame, stream, text, finish);
  const warning = () => console.warn('WeCom progress not acknowledged');
  function progress(text) {
    if (settled || detached || text === last) return;
    last = text;
    lastAt = Date.now();
    const [snapshot] = chunks(text, 20480);
    queue = queue.then(async () => {
      if (detached || settled) return;
      await send(snapshot, false);
      updates++;
    }).catch(warning);
  }
  const first = setTimeout(() => {
    if (!last) progress('Orca 已收到，正在处理…');
  }, 500);
  const heartbeat = setInterval(() => {
    if (Date.now() - lastAt < 15_000) return;
    const elapsed = Math.floor((Date.now() - began) / 1000);
    const base = last.replace(/\n\n_Orca 仍在处理，已用 \d+ 秒。_$/, '');
    progress(base + '\n\n_Orca 仍在处理，已用 ' + elapsed + ' 秒。_');
  }, 5_000);
  const cutoff = setTimeout(() => {
    detached = true;
    clearInterval(heartbeat);
    queue = queue.then(() => send('Orca 还在处理，完成后会把结果发到本会话。', true)).catch(warning);
  }, streamBudget);

  let result;
  try {
    result = await run(msg, progress);
    if (!result?.trim()) throw new Error('empty answer');
  } catch {
    console.warn('Orca turn not confirmed');
    result = '未能确认 Orca 的回复。如已要求启动任务，请先查询进度。';
  } finally {
    settled = true;
    clearTimeout(first);
    clearTimeout(cutoff);
    clearInterval(heartbeat);
  }

  await queue;
  if (!detached) {
    const [head, ...rest] = chunks(result, 20480);
    try {
      await send(head, true);
      result = rest.join('');
    } catch (error) {
      // A missing ACK is ambiguous. Never duplicate a possibly delivered answer.
      if (!error?.errcode) throw error;
      console.warn('WeCom stream rejected', Number(error.errcode));
    }
  }
  for (const content of chunks(result, 4000)) {
    await client.sendMessage(origin, {msgtype:'markdown', markdown:{content}});
  }
  console.log('WeCom replied', frame.body.chattype, 'updates', updates,
    'elapsed_ms', Date.now()-began, detached ? 'follow-up' : 'stream');
}
