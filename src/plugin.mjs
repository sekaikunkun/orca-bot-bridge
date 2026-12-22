import AiBot from '@wecom/aibot-node-sdk';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {router,validate} from './router.mjs';
import {cli} from './orca.mjs';

function executable() {
  const linux = process.platform === 'linux';
  const name = linux ? 'orca-ide' : 'orca';
  return [process.env.ORCA_CLI_COMMAND, join(homedir(),'.local','bin',name),
    '/Applications/Orca.app/Contents/Resources/bin/orca','/usr/local/bin/'+name]
    .find(path => path && existsSync(path)) ?? name;
}

function serial() {
  let tail = Promise.resolve();
  return action => {
    const next = tail.then(action);
    tail = next.catch(()=>{});
    return next;
  };
}

export default function activate(orca, deps = {}) {
  const call = deps.call ?? cli(executable());
  const Client = deps.Client ?? AiBot.WSClient;
  const {storage,secrets,panels} = orca;
  const exclusive = serial(), ledger = serial();
  let client, state = '未连接';
  const history = [];
  function note(label) {
    history.unshift({time:Date.now(),label});
    history.splice(20);
    panels.post('status',{state,history});
  }
  function status(value) { state = value; note(value); }
  function stop() {
    const old = client;
    client = null;
    old?.disconnect();
    status('已断开');
  }
  const reserve = (key,now) => ledger(async()=>{
    const bucket = 'seen.' + key.slice(0,2);
    const rows = (await storage.get(bucket) ?? []).filter(row => now - row.time < 86400000);
    if (rows.some(row => row.key === key)) return false;
    await storage.set(bucket,[...rows,{time:now,key}]);
    return true;
  });
  function register(name,fn) {
    panels.handle(name,input=>exclusive(async()=>{
      try { return await fn(input); }
      catch { return {error:'操作失败，请检查 Orca CLI、系统密钥环和配置。'}; }
    }));
  }
  register('read',async()=>({config:await storage.get('config'),state,history}));
  register('choices',async()=>{
    const [a,j] = await Promise.allSettled([call('agent','list'),call('automations','list')]);
    return {
      sessions:a.value?.agents.filter(x=>x.kind==='chat' && x.orcaSessionId)
        .map(x=>({id:x.orcaSessionId,name:x.title?.slice(0,60)||x.agent})) ?? [],
      jobs:j.value?.automations.map(x=>({id:x.id,name:x.name})) ?? [],
      warning:a.status==='rejected'||j.status==='rejected'
    };
  });
  register('disconnect',()=>{stop(); return {ok:true};});
  register('clear',async()=>{
    stop();
    await secrets.delete('wecom');
    await storage.delete('config');
    history.length=0;
    return {ok:true};
  });
  register('connect',async({botId,secret,routes})=>{
    if (typeof botId!=='string' || !botId.trim() || typeof secret!=='string')
      return {error:'请填写 Bot ID。'};
    try { validate(routes); }
    catch { return {error:'检查用户、群、任务别名及会话是否有效且无重复。'}; }
    if (!secret) {
      const stored = JSON.parse(await secrets.get('wecom') || 'null');
      if (stored?.botId !== botId) return {error:'首次连接或更换机器人时请输入 Secret。'};
      secret = stored.secret;
    } else {
      await secrets.set('wecom',JSON.stringify({botId,secret}));
    }
    await storage.set('config',{botId,routes});
    stop();
    const socket = new Client({botId,secret,maxReconnectAttempts:-1,
      logger:{debug(){},info(){},warn(){},error(){}}});
    client = socket;
    const live = () => client===socket;
    const receive = router({client:socket,botId,routes,reserve,
      activity:type=>{if(live()) note(type==='group'?'收到群聊请求':'收到私聊请求');},
      call:(...args)=>{if (!live()) throw new Error('Disconnected'); return call(...args);}});
    const on = (event,fn)=>socket.on(event,(...args)=>{if(live()) fn(...args);});
    on('authenticated',()=>status('已连接'));
    on('disconnected',()=>status('连接中断'));
    on('reconnecting',()=>status('正在重连'));
    on('error',e=>status(e?.code==='WS_AUTH_FAILURE_EXHAUSTED'?'认证失败':'连接异常'));
    on('event.disconnected_event',()=>{stop(); status('其他客户端已接管');});
    on('message.text',frame=>receive(frame).catch(()=>{if(live()) note('消息处理失败');}));
    status('连接中');
    try { socket.connect(); } catch { stop(); return {error:'无法连接企微。'}; }
    return {ok:true};
  });
}
