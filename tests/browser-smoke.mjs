// Run separately with Playwright available on NODE_PATH and Chrome installed.
// Only the loopback preview and a simulated in-process identity provider are used.
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {fixture,fakeProvider} from './fixture.mjs';
import {passwordHash} from '../scripts/identity.mjs';
import {createGatepass} from '../scripts/server.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const f=fixture(),idp=fakeProvider(f.operator);
const findPort=createServer().listen(0,'127.0.0.1');
await once(findPort,'listening');
const {port}=findPort.address();
await new Promise(resolve=>findPort.close(resolve));
const origin='http://127.0.0.1:'+port;
let elapsed=0;
const app=createGatepass(f.sql,{origin,port,now:()=>Date.now()+elapsed,settings:()=>idp.config,secret:randomUUID(),enableHrms:false});
const browser=await chromium.launch({channel:'chrome',headless:true});
const originalFetch=globalThis.fetch;
const page=await browser.newPage({acceptDownloads:true});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
page.setDefaultTimeout(5500);
const click=act=>page.locator('[data-act="'+act+'"]:visible').first().click();
const nav=name=>page.locator('#navigation').getByText(name,{exact:true}).click();
async function download(action){
 const [file]=await Promise.all([page.waitForEvent('download'),click(action)]);
 return unzipSync(new Uint8Array(await readFile(await file.path())));
}
try{
 const code='BROWSER1';
 idp.config.starter=await passwordHash('663322');
 await f.assign('LOOK02633','Employee',{plant:2,name:'Test Roster Person'});
 const original=await passwordHash('synthetic-old');
 f.db.prepare("UPDATE members SET password_hash=? WHERE employee_code=?").run(original,'LOOK02633');
 await f.assign('sample');
 await f.call('sample','session');
 await f.request('sample');
 globalThis.fetch=idp.fetch;
 app.listen(port,'127.0.0.1');
 await once(app,'listening');
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin&&url.pathname==='/auth/start'){
     const response=await route.fetch({maxRedirects:0});
     const destination=new URL(response.headers().location);
     assert.equal(destination.hostname,'login.microsoftonline.com');
     await route.fulfill({response,headers:{...response.headers(),location:idp.callback(destination).href}});
     return;
   }
   if(url.origin===origin)return route.continue();
   return route.abort();
 });
 await page.goto(origin+'/admin');
 await page.getByText('Sign in with Microsoft').click();
 await nav('Users & workers');
 console.log('Administrator sign-in via synthetic OIDC provider passed');
 const search=page.locator('#employee-search');
 await search.pressSequentially('pERs   roS');
 const results=page.locator('#employee-results');
 assert.ok((await results.innerText()).includes('LOOK02633'));
 await search.fill('lookup-missing');
 assert.equal(await results.locator('[data-act="edit"]').count(),0);
 await search.fill('look-02 633');
 assert.equal(await results.locator('[data-act="edit"]').count(),1);
 await click('reset-password');
 assert.ok((await page.locator('#reset-password').innerText()).includes('Test Roster Person'));
 await page.locator('#reset-password [data-act="close"]').click();
 const hash=()=>f.db.prepare("SELECT password_hash FROM members WHERE employee_code='LOOK02633'").get().password_hash;
 assert.equal(hash(),original);
 await search.fill('02633');
 await click('reset-password');
 await page.locator('#reset-password [type=submit]').click();
 await page.locator('#dialog').waitFor({state:'hidden'});
 assert.equal(hash(),null);
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM security_events WHERE action='reset-password' AND target=?").get(f.email('LOOK02633')).n,1);
 assert.equal(await search.inputValue(),'02633');
 await search.fill('');
 assert.ok(!(await results.innerText()).includes('LOOK02633'));
 console.log('Cross-plant name and partial code search, cancellation and audited password reset passed.');
 await click('bulk');
 const sheet='xl/worksheets/sheet1.xml';
 const template=await download('template');
 const xml=strFromU8(template[sheet]);
 const record='<row r="2">'+[code,'Sample Browser','Alpha','QA','','','','Employee'].map((s,i)=>
   '<c r="'+'ABCDEFGH'[i]+'2" t="inlineStr"><is><t>'+s+'</t></is></c>').join('')+'</row>';
 const file=page.locator('#roster-file');
 const fillWorkbook=async row=>{
   template[sheet]=strToU8(xml.replace(/<row r="2">.*?<\/row>/,row));
   await file.setInputFiles({name:'synthetic.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(zipSync(template))});
   await click('preview');
 };
 await fillWorkbook(record.replace('Employee','Unknown'));
 await page.getByText('1 of 1 rows need correction').waitFor();
 await click('reselect');
 await fillWorkbook(record);
 await page.getByText('1 ready to add').waitFor();
 await click('confirm-upload');
 await page.locator('#dialog').waitFor({state:'hidden'});
 assert.equal(f.db.prepare('SELECT password_hash FROM members WHERE employee_code=?').get(code).password_hash,null);
 console.log('Excel template, invalid row review and individual import passed');
 await page.locator('#employee-search').fill(code);
 await click('edit');
 await click('issue-code');
 await page.locator('#issue-activation [type=submit]').click();
 const activation=await page.locator('#dialog code').innerText();
 assert.ok(/^[a-f0-9]{32}$/.test(activation));
 await click('close');
 await nav('Pass register');
 await page.locator('#search').fill('sample');
 const exported=strFromU8((await download('export'))[sheet]);
 assert.ok(exported.includes('SAMPLE')&&!exported.includes('Private details'));
 assert.equal((exported.match(/<row /g)||[]).length,2);
 await click('back-login');
 await page.locator('#staff-login').waitFor();
 let password=randomUUID();
 assert.equal(await page.locator('[data-v="activate"]').count(),0);
 await page.goto(origin+'/login?activate=1');
 for(const [name,value] of Object.entries({code,activation,password,confirm:password}))
   await page.locator('#staff-login [name="'+name+'"]').fill(value);
 await page.locator('#staff-login [type=submit]').click();
 await page.locator('#title').getByText('My gate passes',{exact:true}).waitFor();
 console.log('Filtered XLSX export, logout and individual activation passed');
 await click('password');
 const newPassword='337799';
 for(const [name,value] of Object.entries({password,newPassword,confirm:newPassword}))
   await page.locator('#change-password [name="'+name+'"]').fill(value);
 await page.locator('#change-password [type=submit]').click();
 await page.locator('#dialog').waitFor({state:'hidden'});
 password=newPassword;
 await click('back-login');
 await page.locator('#staff-login').waitFor();
 assert.equal((await page.context().cookies()).filter(c=>c.name==='gatepass').length,0);
 assert.deepEqual(errors,[]);
 await page.reload();
 await page.locator('#staff-login').waitFor();
 console.log('Sign-out cleared the browser session across reloads.');
 await page.locator('#staff-login [name=code]').fill(code);
 await page.locator('#staff-login [name=password]').fill(password);
 await page.locator('#staff-login [type=submit]').click();
 await page.locator('#navigation').getByText('Register',{exact:true}).waitFor();
 await nav('Register');
 elapsed=14*60_000;
 await page.reload();
 await page.locator('#title').getByText('Register',{exact:true}).waitFor();
 elapsed=16*60_000;
 await page.reload();
 await page.locator('#staff-login').waitFor();
 assert.equal(await page.locator('#workspace').innerText(),'');
 assert.equal(await page.locator('#current-name').innerText(),'');
 assert.deepEqual(errors,[]);
 console.log('Idle workstation locked and cleared employee content without browser errors.');
 const starter='663322';
 idp.config.starter=await passwordHash(starter);
 f.db.prepare("UPDATE members SET password_hash=NULL WHERE employee_code=?").run(code);
 await page.goto(origin+'/login');
 for(let i=0;i<2;i++){
   await page.locator('#staff-login [name=code]').fill(code);
   await page.locator('#staff-login [name=password]').fill(starter);
   await page.locator('#staff-login [type=submit]').click();
   await page.locator('[data-act=password]').waitFor();
   assert.equal(await page.locator('[name=newPassword]').count(),0);
   // A refresh can arrive with no history state or with the skip-to-content fragment.
   if(i===0)await page.evaluate(()=>history.replaceState(null,''));
   else await page.evaluate(()=>location.hash='main');
   await page.reload();
   await page.locator('#title').getByText('My gate passes',{exact:true}).waitFor();
   await click('back-login');
   await page.locator('#staff-login').waitFor();
 }
 assert.deepEqual(errors,[]);
 console.log('Two default-password sign-ins without a change prompt passed.');
} catch(error){
 console.error('Browser state',await page.title(),await page.locator('#login-error,#error').allTextContents(),errors);
 throw error;
} finally{
 globalThis.fetch=originalFetch;
 await browser.close();
 await new Promise(resolve=>app.close(resolve));
 f.db.close();
}
