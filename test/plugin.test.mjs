import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import activate from '../plugin/worker.mjs';

const sample={botId:'demo',secret:'demo-secret',routes:[{type:'single',id:'u',users:['u']}]};
function fixture() {
  const storage=new Map(), secrets=new Map(), posts=[], clients=[], handlers={};
  const host={storage,secrets,panels:{
    handle(name,fn){handlers[name]=fn;},post(name,data){posts.push(structuredClone(data));}
  }};
  class Client extends EventEmitter {
    constructor(opts){ super();this.options=opts;clients.push(this);this.replies=[]; }
    connect(){this.emit('authenticated');}
    disconnect(){this.closed=true;}
    async replyStream(_frame,_id,text){this.replies.push(text);}
  }
  const call=async name=>name==='agent'?{agents:[
    {kind:'chat',orcaSessionId:'abc',title:'Demo',lastAssistantMessage:'hidden'},
    {kind:'terminal',orcaSessionId:'other'}]}:{automations:[{id:'x',name:'Job',prompt:'hidden'}]};
  const start=()=>activate(host,{Client,call});
  start();
  return {storage,secrets,clients,handlers,posts,start};
}

test('no automatic connection; project only safe choice fields',async()=>{
  const {handlers:h,clients}=fixture();
  assert.equal(clients.length,0);
  assert.deepEqual(await h.choices(),{sessions:[{id:'abc',name:'Demo'}],jobs:[{id:'x',name:'Job'}],warning:false});
  assert.ok((await h.connect({...sample,routes:[]})).error);
  assert.equal(clients.length,0);
});
test('secret never returned, reused only for same bot, cleared on request',async()=>{
  const {handlers:h,secrets,storage,posts,clients}=fixture();
  assert.ok((await h.connect(sample)).ok);
  const info=await h.read();
  assert.equal(info.state,'已连接');
  assert.ok(!JSON.stringify([info,posts,...storage]).includes(sample.secret));
  assert.ok((await h.connect({...sample,botId:'other',secret:''})).error);
  assert.ok((await h.connect({...sample,secret:''})).ok);
  assert.equal(clients[1].options.secret,sample.secret);
  assert.ok(clients[0].closed);
  await h.clear();
  assert.equal(secrets.size,0);
  assert.ok(clients[1].closed);
  assert.ok(!(await h.read()).config);
});
test('keyring failure closes access without plaintext fallback',async()=>{
  const {handlers:h,secrets,clients,storage}=fixture();
  secrets.set=()=>{throw Error('locked');};
  assert.ok((await h.connect(sample)).error);
  assert.equal(clients.length+storage.size,0);
});
test('replayed and disconnected events never dispatch twice',async()=>{
  const {handlers:h,clients,start,posts}=fixture();
  const event={body:{aibotid:'demo',chattype:'single',from:{userid:'u'},msgid:'1',text:{content:'/help'}}};
  const tick=()=>new Promise(r=>setImmediate(r));
  await h.connect(sample);
  for(let n=0;n<2;n++) clients[0].emit('message.text',event);
  await tick();
  assert.equal(clients[0].replies.length,1);
  await h.disconnect();
  clients[0].emit('message.text',{body:{...event.body,msgid:'2'}});
  start();
  await h.connect(sample);
  clients[1].emit('message.text',event);
  await tick();
  assert.equal(clients[0].replies.length,1);
  assert.equal(clients[1].replies.length,0);
  assert.ok(!JSON.stringify(posts).includes('/help'));
});
