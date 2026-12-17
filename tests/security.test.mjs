import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,fakeProvider} from './fixture.mjs';
import {createIdentity,idleMs} from '../scripts/identity.mjs';
import {expirePasses} from '../dist/server/index.js';
import {smoke} from './sql-smoke.mjs';
import {dialect} from '../scripts/gatepass-db.mjs';

function setup(t){
 const f=fixture();
 t.after(()=>f.db.close());
 let stamp=Date.now();
 const idp=fakeProvider(f.operator);
 const auth=createIdentity(f.sql,{origin:'https://example.test',policy:()=>idp.config,secret:randomUUID(),now:()=>stamp});
 return {...f,auth,idp,advance:ms=>stamp+=ms};
}

test('H1 named admin, signed OIDC, required MFA, logout, maximum lifetime and revoked assignment',async t=>{
 const {auth,idp,advance,admin,call}=setup(t);
 t.mock.method(globalThis,'fetch',idp.fetch);
 const start=async()=>{
   const {url,bind}=await auth.begin();
   assert.equal(url.searchParams.get('code_challenge_method'),'S256');
   const callback=idp.callback(url);
   return ()=>auth.finish(callback,bind);
 };
 await call('admin','admin/setup',{},403);
 idp.claims.acrs=[];
 await assert.rejects((await start())(),{status:403});
 idp.claims.acrs=['c1'];
 const enter=await start(),raw=await enter();
 await assert.rejects(enter(),{status:401});
 assert.equal((await auth.authenticate(raw,'admin')).email,admin);
 await assert.rejects(auth.authenticate(raw,'staff'),{status:401});
 auth.logout(raw);
 await assert.rejects(auth.authenticate(raw,'admin'),{status:401});
 const second=await (await start())();
 idp.config.admins=[];
 await assert.rejects(auth.authenticate(second,'admin'),{status:401});
 idp.config.admins=[idp.claims.oid];
 const third=await (await start())();
 for(let n=0;n<5;n++){advance(600000);await auth.authenticate(third,'admin',true)}
 advance(600000);
 await assert.rejects(auth.authenticate(third,'admin'),{status:401});
});
test('H2 manual activation is private, one-use, expiring and invalidates prior credentials',async t=>{
 const {assign,manage,auth,db,email,advance}=setup(t);
 await assign('Solo');
 const account=email('Solo'),login={code:'Solo',password:randomUUID()};
 const issue=()=>manage('activation',{email:account});
 const stored=()=>db.prepare('SELECT password_hash FROM members WHERE email=?').get(account).password_hash;
 assert.equal(stored(),null);
 await assert.rejects(auth.staff(login),{status:401});
 const first=await issue();
 assert.ok(!stored().includes(first.code));
 advance(16*60000);
 await assert.rejects(auth.staff({...login,activation:first.code}),{status:401});
 advance(-16*60000); // Return to the issuing worker's clock for the fresh code.
 const {code}=await issue();
 const enlist=()=>auth.staff({...login,activation:code});
 const outcomes=await Promise.allSettled([enlist(),enlist()]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 const session=await auth.staff(login);
 assert.equal((await auth.authenticate(session,'staff')).email,account);
 await issue();
 await assert.rejects(auth.authenticate(session,'staff'),{status:401});
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM security_events').all()).includes(code));
});
test('H2 bulk staff stay locked until individual enrolment, workers have no login',async t=>{
 const {db,manage}=setup(t);
 const csv='Plant Code,Employee ID,Full Name,Department,Role\nCH01,S1,Sample,QA,Employee\nCH01,W1,Worker,QA,Worker';
 const preview=await manage('import',{action:'preview',plant:1,csv});
 assert.equal(preview.invalid,0);
 await manage('import',{action:'confirm',plant:1,csv,signature:preview.signature});
 assert.equal(db.prepare('SELECT count(*) n FROM members WHERE password_hash IS NULL').get().n,2);
 const worker=db.prepare("SELECT email FROM members WHERE employee_code='W1'").get();
 await manage('activation',worker,400);
});
test('M1 background polls do not renew staff sessions and explicit activity is bounded',async t=>{
 const {assign,manage,auth,advance,email}=setup(t);
 await assign('desk','Gate');
 const {code}=await manage('activation',{email:email('desk')});
 const login={code:'desk',password:randomUUID()};
 const token=await auth.staff({...login,activation:code});
 advance(idleMs-1);
 await auth.authenticate(token,'staff');
 advance(1);
 await assert.rejects(auth.authenticate(token,'staff'),{status:401});
 const next=await auth.staff(login);
 advance(idleMs-1);await auth.authenticate(next,'staff',true);
 advance(5);await auth.authenticate(next,'staff');
 advance(8*3600000);await assert.rejects(auth.authenticate(next,'staff'),{status:401});
});
test('H4 two decisions required, no administrator override, M2 corrections and expiry retain evidence',async t=>{
 const {manage,call,assign,email,request,db,DB}=setup(t);
 for(const [code,role] of [['emp','Employee'],['a','HOD'],['b','HOD'],['gate','Gate']]){
   await assign(code,role);
   await call(code,'session');
 }
 await manage('department',{plant:1,name:'QA',approvers:[email('a'),email('b')]});
 const approved=async()=>{
   const {id}=await request('emp');
   await manage('approve',{id},403);
   await call('a','action',{id,action:'approve'});
   await manage('approve',{id},403);
   await call('gate','action',{id,action:'exit'},409);
   await call('b','action',{id,action:'approve'});
   return id;
 };
 const id=await approved();
 await call('gate','action',{id,action:'exit'});
 await call('gate','action',{id,action:'return'});
 const load=()=>db.prepare('SELECT * FROM passes WHERE id=?').get(id);
 const original=load();
 const correction={id,field:'out_at',time:original.out_at-1,reason:'Supervisor log entry'};
 await manage('correction',correction,403);
 await call('corrector','manage/correction',correction);
 assert.equal(load().out_at,correction.time);
 assert.equal(JSON.parse(load().history).at(-1).previous,original.out_at);
 const details=db.prepare("SELECT details FROM security_events WHERE action='correction.reason'").get().details;
 assert.equal(JSON.parse(details).reason,correction.reason);
 assert.ok(!JSON.stringify(await call('gate','passes')).includes(correction.reason));
 const other=await approved();
 db.prepare("UPDATE passes SET pass_date='2000-01-01' WHERE id=?").run(other);
 await expirePasses(DB);await expirePasses(DB);
 const expired=db.prepare('SELECT * FROM passes WHERE id=?').get(other);
 assert.equal(expired.status,'Expired');
 assert.equal(JSON.parse(expired.history).filter(e=>e.role==='System').length,1);
});
test('M2 grants and revocation are attributable, append-only and roll back with a failed audit write',async t=>{
 const {db,assign,email,admin}=setup(t);
 await assign('r','HR',{readPlants:[2]});
 await assign('r','HR',{currentEmail:email('r'),readPlants:[]});
 const events=db.prepare('SELECT * FROM security_events ORDER BY id').all();
 assert.equal(events.length,2);
 assert.equal(events[1].actor,admin);
 const {before,after}=JSON.parse(events[1].details);
 assert.deepEqual(JSON.parse(before.register_access).plants,[2]);
 assert.deepEqual(JSON.parse(after.register_access).plants,[]);
 assert.throws(()=>db.exec('DELETE FROM security_events'),/append only/);
 db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON security_events BEGIN SELECT RAISE(ABORT,'failure'); END;");
 await assert.rejects(assign('New'));
 assert.equal(db.prepare('SELECT COUNT(*) n FROM members').get().n,1);
});
test('M3 server checks current grant, selection, redaction and audited export count',async t=>{
 const {db,assign,email,call,request}=setup(t);
 await assign('reader','HR',{plant:2,readPlants:[1]});
 await call('reader','session');
 for(const code of ['single','other']){
   await assign(code);await call(code,'session');await request(code);
 }
 const filters={page:'Register',plant:1,status:'Pending',search:'single'};
 const {rows}=await call('reader','export',filters);
 assert.equal(rows.length,1);
 assert.equal(rows[0].length,12);
 assert.equal(rows[0][4],'SINGLE');
 assert.ok(!JSON.stringify(rows).includes('Private details'));
 await assign('reader','HR',{currentEmail:email('reader'),plant:2,readPlants:[]});
 assert.deepEqual((await call('reader','export',filters)).rows,[]);
 const events=db.prepare("SELECT details FROM security_events WHERE action='register.export' ORDER BY id").all();
 assert.deepEqual(events.map(e=>JSON.parse(e.details).count),[1,0]);
 assert.ok(!events[0].details.includes('single'));
});
test('approval, gate and HRMS smoke scenarios roll back in the isolated SQLite adapter',async t=>{
 const {db,sql}=setup(t);
 const stop=new Error('rollback');
 await assert.rejects(sql.transaction(async tx=>{await smoke(tx);throw stop}),err=>err===stop);
 for(const table of ['members','passes','hrms_runs','security_events'])
   assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
 assert.match(dialect("UPDATE passes SET history=json_insert(history,'$[#]',json(?)) WHERE id=?"),/JSON_MODIFY/);
});

test('H1 limited login attempts and H2 unactivated staff cannot use a password',async t=>{
 const {auth,advance,assign}=setup(t);
 await assign('Locked');
 for(let i=0;i<6;i++)await assert.rejects(auth.staff({code:'Locked',password:'short'}),{status:401});
 await assert.rejects(auth.staff({code:'Locked',password:'short'}),{status:429});
 advance(61000);
 await assert.rejects(auth.staff({code:'Locked',password:randomUUID()}),{status:401});
});
test('H4 a delegated request never consumes a mandatory signature',async t=>{
 const {manage,call,assign,email}=setup(t);
 for(const [code,role] of [['person','Employee'],['one','HOD'],['two','HOD']]){
   await assign(code,role);
   await call(code,'session');
 }
 await manage('department',{plant:1,name:'QA',approvers:[email('one'),email('two')]});
 await call('one','passes',{date:new Date(Date.now()+19800000).toISOString().slice(0,10),
   reason:'Test',due:Date.now()+7200000,key:randomUUID(),workerCode:'PERSON',workerPlant:1},409);
});
test('M4 browser bundle embeds exactly the lockfile version of the Excel reader',async()=>{
 const {readFileSync}=await import('node:fs');
 const root=new URL('../',import.meta.url);
 const read=file=>readFileSync(new URL(file,root),'utf8');
 const pkg=JSON.parse(read('package-lock.json')).packages['node_modules/fflate'];
 assert.equal(pkg.version,'0.8.4');
 const {default:worker}=await import('../dist/server/index.js');
 const code=await (await worker.fetch(new Request('https://example.test/app.js'),{})).text();
 assert.ok(code.includes(read('node_modules/fflate/umd/index.js')));
});
