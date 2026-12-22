import {WebSocketServer} from 'ws';
import AiBot from '@wecom/aibot-node-sdk';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import activate from './plugin/worker.mjs';

const server=new WebSocketServer({host:'127.0.0.1',port:0});
await once(server,'listening');
const handlers={};
const host={storage:new Map(),secrets:new Map(),panels:{handle:(k,f)=>handlers[k]=f,post(){}}};
class Local extends AiBot.WSClient {
  constructor(opts){super({...opts,wsUrl:'ws://127.0.0.1:'+server.address().port});}
}
activate(host,{Client:Local,call:async()=>({runs:[{automationId:'test',status:'completed'}]})});
const deadline=setTimeout(()=>{throw Error('Local socket timeout');},5000);
try{
  const incoming=once(server,'connection');
  await handlers.connect({botId:'example',secret:'test',routes:[
    {type:'single',id:'visitor',users:['visitor'],jobs:{build:'test'}}]});
  const [ws]=await incoming;
  const next=async()=>JSON.parse((await once(ws,'message'))[0]);
  const send=value=>ws.send(JSON.stringify(value));
  const subscribe=await next();
  assert.equal(subscribe.cmd,'aibot_subscribe');
  send({headers:subscribe.headers,errcode:0});
  send({cmd:'aibot_msg_callback',headers:{req_id:'mock'},body:{
    aibotid:'example',msgid:'m1',chattype:'single',from:{userid:'visitor'},msgtype:'text',
    text:{content:'/status build'}}});
  const reply=await next();
  assert.equal(reply.body.stream.content,'build · completed');
  assert.equal(reply.body.stream.finish,true);
  send({headers:reply.headers,errcode:0});
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal((await handlers.read()).state,'已连接');
  console.log('Local WebSocket check passed');
}finally{
  clearTimeout(deadline);
  await handlers.disconnect();
  server.close();
}
