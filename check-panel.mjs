import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium'});
try {
  const page=await browser.newPage({viewport:{width:340,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.orca={plugin:{
      on(_name,fn){window.notify=fn;},
      async request(name,data) {
        if(name==='read') return {config:null,state:'未连接',history:[]};
        if(name==='choices') return {sessions:[{name:'Demo agent',id:'s1'}],jobs:[{name:'Test',id:'t1'}]};
        if(name==='connect') window.submitted=data;
        window.notify({state:name==='connect'?'已连接':'已断开',history:[]});
        return {ok:true};
      }
    }};
  });
  await page.goto(new URL('./plugin/index.html',import.meta.url).href);
  page.setDefaultTimeout(4000);
  await page.fill('#bot','example-bot');
  await page.fill('#secret','test-value');
  await page.fill('.identity','example-user');
  await page.selectOption('.session','s1');
  await page.click('.task');
  await page.fill('.job input','build');
  await page.selectOption('.job select','t1');
  await page.click('#connect');
  await page.waitForSelector('#state.online');
  assert.equal(await page.inputValue('#secret'),'');
  assert.deepEqual(await page.evaluate(()=>window.submitted.routes),[
    {id:'example-user',users:['example-user'],type:'single',session:'s1',jobs:{build:'t1'},allowRun:false}]);
  if(process.env.PREVIEW) await page.screenshot({path:process.env.PREVIEW,fullPage:true});
  await page.click('#add');
  await page.locator('.type').last().selectOption('group');
  assert.ok(await page.locator('.users').last().isVisible());
  await page.click('#stop');
  assert.equal(await page.textContent('#state'),'已断开');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
  console.log('Panel checks passed');
} finally {await browser.close();}
