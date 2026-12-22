import {router} from './router.mjs';
import {readFileSync} from 'node:fs';

const {routes} = JSON.parse(readFileSync(new URL('../config.example.json',import.meta.url)));
const client = {async replyStream(_frame,_id,text) { console.log(text); }};
const call = async () => ({runs:[{automationId:'example-automation-id',status:'completed'}]});
const receive = router({client,botId:'sample',routes,call});
for (const content of ['/help','/status demo','/run demo']) {
  console.log('> ' + content);
  await receive({body:{aibotid:'sample',chattype:'single',from:{userid:'example-user'},
    msgid:content,text:{content}}});
}
