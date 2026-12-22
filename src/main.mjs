import {readFileSync,mkdirSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import AiBot from '@wecom/aibot-node-sdk';
import {cli} from './orca.mjs';
import {router} from './router.mjs';

process.umask(0o077);
const {WECOM_BOT_ID:botId,WECOM_SECRET:secret,ORCA_BIN:binary} = process.env;
try {
  if (!botId || !secret || !binary || !isAbsolute(binary)) throw new Error();
  const {routes} = JSON.parse(readFileSync('config.json','utf8'));
  mkdirSync('.state',{recursive:true,mode:0o700});
  const client = new AiBot.WSClient({botId,secret,maxReconnectAttempts:-1,
    logger:{debug(){}, info(){}, warn(){}, error(){}}});
  const receive = router({client,botId,routes,call:cli(binary),file:'.state/events.sqlite'});
  client.on('authenticated',()=>console.log('WeCom connected'));
  client.on('error',()=>console.error('WeCom connection error'));
  client.on('event.disconnected_event',()=>process.exit(78));
  client.on('message.text',frame=>receive(frame).catch(()=>console.error('Message handling failed')));
  client.connect();
} catch {
  console.error('Check config.json, .state permissions, ORCA_BIN, WECOM_BOT_ID and WECOM_SECRET');
  process.exitCode = 1;
}
