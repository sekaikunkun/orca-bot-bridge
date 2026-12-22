import test from 'node:test';
import assert from 'node:assert/strict';
import {handle, request} from '../src/wecom.mjs';

const sample = {aibotid:'demo',chattype:'group',chatid:'g1',from:{userid:'admin'},
    msgid:'event',text:{content:'@Demo　检查测试任务'}};

test('transport preserves group and private frames after routing',async()=>{
  for(const [user,chat] of [['admin','group'],['other','group'],['third','single']]){
    const frame={body:{...sample,from:{userid:user},chattype:chat,chatid:user}};
    let called = 0;
    const client = {replyStream:async(origin,id,reply,finish)=>{
      assert.equal(origin,frame);
      assert.ok(id);
      assert.equal(reply,'receipt');
      assert.equal(finish,true);
      called++;
    }};
    await handle(client,frame,'demo',async msg=>{
      assert.equal(msg.text,sample.text.content);
      assert.equal(msg.id,'event');
      assert.match(msg.scope, new RegExp('^'+chat+'-[a-f0-9]{64}$'));
      return 'receipt';
    });
    assert.equal(called,1);
  }
});

test('ignore misrouted and non-message frames',()=>{
  for(const change of [{aibotid:'other'},{from:{}},{chattype:'event'},{text:null},{chatid:''},{msgid:''}])
    assert.equal(request({...sample,...change},'demo'),undefined);
});

test('a failed operation cannot leak internal command errors',async()=>{
  let result;
  const client = {replyStream:async(frame,id,text)=>{result=text}};
  await handle(client,{body:sample},'demo',async()=>{throw new Error('private')});
  assert.match(result,/未能确认/);
  assert.doesNotMatch(result,/private/);
});

test('separate private contacts and groups, preserve natural phrasing',()=>{
  const route = (chattype,chatid,userid) => request({...sample,chattype,chatid,
      from:{userid},text:{content:'@Demo　任务进展如何？'}},'demo');
  const group = route('group','one','a');
  assert.equal(group.text,'@Demo　任务进展如何？');
  assert.equal(group.scope,route('group','one','b').scope);
  assert.notEqual(group.actor,route('group','one','b').actor);
  assert.equal(group.actor,route('group','one','a').actor);
  assert.notEqual(group.scope,route('group','two','a').scope);
  assert.notEqual(group.scope,route('single','one','one').scope);
  assert.notEqual(route('single','','a').scope,route('single','','b').scope);
});

test('use the addressed bot ID and preserve the full WeCom text',()=>{
  for (const content of ['@demo 重新运行示例',
      '@demo 编辑部 对的 for test purpose','@任意 显示名　发吧',
      '  @其他人 这份发了吗？  ','对的 for test purpose','@Demo 回复 @另一位']) {
    const body={...sample,text:{content}};
    assert.equal(request(body,'demo').text,content);
    assert.equal(request({...body,aibotid:'different'},'demo'),undefined);
  }
  assert.equal(request({...sample,text:{content:'  '}},'demo'),undefined);
});

const tick = () => new Promise(resolve => setImmediate(resolve));

test('native progress replaces the same stream and closes only once, after the last ACK', async t => {
  t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
  const frames = [];
  let done, acknowledge;
  const client = {async replyStream(frame, id, text, finish) {
    frames.push({id, text, finish});
    if (text === '正在核实回执') await new Promise(resolve => {acknowledge = resolve;});
  }};
  const received = {body:sample};
  let runs = 0;
  const run = async (msg, update) => {
    runs++;
    await new Promise(resolve => {done = resolve;});
    update('正在核实回执');
    update('正在核实回执');
    await tick();
    return '最终结果';
  };
  const pending = [handle(client, received, 'demo', run), handle(client, received, 'demo', run)];
  t.mock.timers.tick(501);
  await tick();
  assert.equal(frames.length,1);
  assert.equal(frames[0].finish,false);
  done();
  await tick();
  assert.equal(frames.at(-1).text,'正在核实回执');
  acknowledge();
  await Promise.all(pending);
  t.mock.timers.tick(300_000);
  await tick();
  assert.equal(runs,1);
  assert.equal(new Set(frames.map(f=>f.id)).size,1);
  assert.deepEqual(frames.map(f=>f.finish),[false,false,true]);
  assert.equal(frames.at(-1).text,'最终结果');
});

test('long jobs close the short stream and send one result to the original group or DM',async t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval','Date']});
  for (const kind of ['single','group']) {
    const frames = [], sent = [];
    let done;
    const client = {
      async replyStream(frame,id,text,finish) {frames.push({id,text,finish});},
      async sendMessage(id,body) {sent.push([id,body.markdown.content]);}
    };
    const body={...sample,chattype:kind};
    const job=handle(client,{body},'demo',async (msg, progress)=>{
      progress('我先核对运行记录。');
      await new Promise(resolve=>{done=resolve;});
      progress('迟到的中间消息');
      return '最终结论';
    });
    await tick();
    t.mock.timers.tick(175_000);
    await tick();
    assert.ok(frames.some(f=>f.text.includes('已用')));
    assert.equal(frames.filter(f=>f.finish).length,0);
    t.mock.timers.tick(100_000);
    await tick();
    assert.equal(frames.filter(f=>f.finish).length,1);
    assert.match(frames.at(-1).text,/本会话/);
    done();
    await job;
    assert.ok(!frames.some(f=>f.text.includes('迟到')));
    assert.deepEqual(sent,[[kind==='single'?'admin':'g1','最终结论']]);
  }
});

test('a rejected final uses the originating conversation, a lost ACK never duplicates',async()=>{
  const sent = [];
  const client = {
    async replyStream(){throw {errcode: 1};},
    async sendMessage(id,body){sent.push([id,body.markdown.content]);}
  };
  await handle(client,{body:sample},'demo',async()=> '已核实');
  client.replyStream=async()=>{throw new Error('ack timeout');};
  await assert.rejects(handle(client,{body:sample},'demo',async()=> '不重复'),/ack timeout/);
  assert.deepEqual(sent,[['g1','已核实']]);
});

test('long UTF-8 replies preserve all text within the two message limits',async()=>{
  const result = '🙂中文'.repeat(3200), sent = [];
  const client = {
    async replyStream(frame,id,text,finish){
      assert.ok(finish && Buffer.byteLength(text)<=20480);
      sent.push(text);
    },
    async sendMessage(id,body) {
      assert.ok(Buffer.byteLength(body.markdown.content)<=4000);
      sent.push(body.markdown.content);
    }
  };
  await handle(client,{body:sample},'demo',async()=> result);
  assert.equal(sent.join(''),result);
});
