import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {router,validate} from '../src/router.mjs';
import {dispatch} from '../src/orca.mjs';

const route = {type:'group',id:'g',users:['u'],jobs:{demo:'task-1'}};
const frame = {body:{chattype:'group',chatid:'g',from:{userid:'u'},msgid:'01',
  aibotid:'b',text:{content:'@Bot /status demo'}}};
test('reject ambiguous bindings',()=>{
  for (const routes of [[],[route,route],[{...route,users:[]}],[{...route,allowRun:'false'}],
    [route,{...route,id:'g2'}].map(r=>({...r,session:'same'}))])
    assert.throws(()=>validate(routes));
});
test('filter sender, group, channel and bot before dispatch',async()=>{
  const replies = [], calls = [];
  const client = {async replyStream(_f,_id,text) { replies.push(text); }};
  const receive = router({client,botId:'b',routes:[route],call:async (...args)=>{
    calls.push(args);
    return {runs:[{automationId:'task-1',status:'completed',outputSnapshot:'private'}]};
  }});
  for (const change of [{from:{userid:'v'}},{chatid:'h'},{chattype:'single'},{aibotid:'c'}])
    await receive({body:{...frame.body,...change}});
  assert.equal(calls.length,0);
  await receive(frame);
  assert.deepEqual(calls,[['automations','runs','--id','task-1','--limit','1']]);
  assert.deepEqual(replies,['demo · completed']);
});
test('no implicit writes, arbitrary aliases or chat', async()=>{
  for (const input of ['/run demo','/run other','/status constructor','/run demo && exit','hi'])
    await dispatch(assert.fail,route,input);
});
test('claim survives a restart even on ambiguous execution',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'bridge-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let count = 0;
  const opts = {client:{async replyStream(){}},botId:'b',file:join(dir,'db'),
    routes:[{...route,allowRun:true}],call:async (...args)=>{
      count++;
      assert.deepEqual(args,['automations','run','task-1']);
      throw new Error('timeout');
    }};
  const run = {body:{...frame.body,text:{content:'/run demo'}}};
  await router(opts)(run);
  await router(opts)(run);
  assert.equal(count,1);
});
test('poll without resending and deliver only matching reply',async()=>{
  let sends = 0, polls = 0, prompt;
  const receipt = {orcaSessionId:'s',requestId:'r'};
  const call = async (_,action,target,text)=>{
    if (action === 'send') { sends++; prompt = text; return {status:'accepted',receipt}; }
    if (action === 'wait') return {...receipt,status:polls++?'done':'timed_out',turn:'own',outcome:'success'};
    return {...receipt,state:'done',entries:[
      {kind:'message',role:'user',text:prompt},{kind:'tool',text:'hidden'},
      {kind:'message',role:'assistant',text:'answer'}]};
  };
  assert.equal(await dispatch(call,{session:'s'},'hello'),'answer');
  assert.equal(sends,1);
  assert.equal(polls,2);
});
test('wrong receipt, shared turn and unrelated history are rejected',async()=>{
  for (const kind of ['receipt','shared','history']) {
    const receipt = {orcaSessionId:'s',requestId:'r'};
    const call = async (_,action)=>{
      if (action === 'send') return {status:'accepted',receipt};
      if (action === 'wait') return {...receipt,requestId:kind==='receipt'?'x':'r',
        status:'done',turn:kind==='shared'?'shared':'own',outcome:'success'};
      return {...receipt,entries:[{kind:'message',role:'user',text:'other'},
        {kind:'message',role:'assistant',text:'private'}]};
    };
    await assert.rejects(dispatch(call,{session:'s'},'hello'));
  }
});
