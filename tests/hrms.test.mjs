import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { createHrms } from '../scripts/hrms.mjs';

const mapping={code:'Code',name:'Name',branch:'Plant',department:'Department',status:'Employment',manager:'Manager',leaving:'DOL'};
const employee={code:'EMP1',name:'Test employee',department:'Production',branch:'Forge',manager:'H1',status:'Active'};
const head={code:'H1',name:'Test manager',department:'Operations',branch:'CH12',manager:'',status:'1'};
function make(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const folder=new URL('../drizzle/',import.meta.url);
 for(const file of readdirSync(folder).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL(file,folder),'utf8'));
 db.exec("INSERT INTO plant_names(plant,name) VALUES (11,'Forging'),(12,'Mumbai')");
 const data={rows:[{...employee},{...head}],revoked:[],offline:false};
 const service=createHrms(db,{
   targets:()=>['sql','windows'].map(auth=>({server:'sql.example.test',port:1433,database:'hr',username:'reader',auth})),forgetSessions:e=>data.revoked.push(e),
   connector:async({action,connection,linked})=>{
     if(linked)data.linked=linked;
     (data.flags??=[]).push(connection.trustServerCertificate);
     if(data.offline)throw Error('offline');
     if(action==='test')return {views:[{id:41,schema:'dbo',name:'Roster'}],account:'test',sealed:'private-value'};
     if(connection.view.id===-1){
       if(action==='columns')return {branches:data.rows.map(r=>({name:r.branch,count:1}))};
       assert.equal(connection.mapping.code,'EmployeeCode');
       return {rows:data.rows};
     }
     if(action==='columns')return {columns:Object.values(mapping)};
     assert.deepEqual(connection.mapping,mapping);
     return {rows:data.rows};
   }
 });
 const run=(action,body={})=>service.request({action,...body},'test');
 const preview=async(trustServerCertificate)=>{
   const {token}=await run('test',{server:'sql.example.test',port:1433,auth:'sql',database:'hr',username:'reader',password:'example',trustServerCertificate});
   await run('columns',{id:41,token});
   return run('preview',{token,mapping,active:'Active,1',inactive:'Inactive,0',branches:[{name:'Forge',plant:11}]});
 };
 const confirm=async()=>run('confirm',{token:(await preview()).token});
 const row=()=>db.prepare("SELECT * FROM hrms_members WHERE employee_code='EMP1'").get();
 return {db,service,data,preview,confirm,run,row};
}

test('both Forging branches share CH11 in preview and repeat sync',async t=>{
 const {run,data,db}=make(t);
 db.exec("UPDATE plant_names SET name='3/14 FORGING' WHERE plant=11");
 data.rows=[{...employee,branch:'3/14 FORGING'},{...head,branch:'4/28 Forging',status:'Active'}];
 const {token}=await run('test',{server:'sql.example.test',port:1433,auth:'windows',database:'hr'});
 const {branches}=await run('columns',{token,id:-1});
 assert.deepEqual(branches,[{name:'3/14 FORGING',count:2}]);
 const plan=await run('preview',{token,branches:[]});
 assert.equal(plan.errorCount,0);
 await run('confirm',{token:plan.token});
 assert.equal(db.prepare('SELECT count(*) n FROM members WHERE plant=11').get().n,2);
 assert.equal((await run('sync')).summary.unchanged,2);
});

test('all active plants keep company identities and flag incomplete profiles',async t=>{
 const {run,data,row,db}=make(t);
 data.rows=[{...employee,branch:'3/14 FORGING',department:''},{...head,branch:'3/22 MUMBAI OFFICE',status:'Active'}];
 const {token,views}=await run('test',{server:'sql.example.test',port:1433,auth:'windows',database:'hr'});
 assert.equal(views[0].id,-1);
 const {branches}=await run('columns',{token,id:-1});
 assert.equal(branches.length,2);
 const pairs=branches.map(({name},i)=>({name,plant:11+i}));
 const partial=await run('preview',{token,branches:pairs.slice(0,1)});
 assert.ok(partial.errorCount);
 const plan=await run('preview',{token,branches:pairs});
 assert.equal(plan.errorCount,0);
 assert.equal(plan.summary.added,2);
 assert.ok(plan.warnings.some(w=>w.message.includes('No eligible direct manager')));
 assert.equal(row(),undefined);
 await run('confirm',{token:plan.token});
 assert.equal(row().department,'Unassigned');
 assert.equal(row().plant,11);
 assert.equal(db.prepare("SELECT plant FROM hrms_members WHERE employee_code='H1'").get().plant,12);
});

test('HRMS enforces destination policy and trusted certificates on setup and saved sync',async t=>{
 const {preview,run,data,db,service}=make(t);
 await assert.rejects(preview(true),/verification/);
 await assert.rejects(preview('true'),/verification/);
 await assert.rejects(run('test',{server:'other.example.test',port:1433,database:'hr',auth:'windows'}),/approve/);
 assert.equal(data.flags,undefined);
 const {token}=await preview();
 await run('confirm',{token});
 await run('sync');
 assert.deepEqual(data.flags,Array(4).fill(false));
 await run('schedule',{auto:true,minutes:15});
 db.exec("UPDATE hrms_config SET next_at=0,settings=json_set(settings,'$.trustServerCertificate',json('true'))");
 await assert.rejects(service.tick(),/approve/);
 assert.equal(data.flags.length,4);
 db.exec("UPDATE hrms_config SET settings=json_set(settings,'$.server','other.example.test','$.trustServerCertificate',json('false'))");
 await assert.rejects(run('sync'),/approve/);
 assert.equal(data.flags.length,4);
});

test('direct HRMS feed checks linked departures and clears existing credentials',async t=>{
 const {run,row,db,data}=make(t);
 data.rows=[{...employee,branch:'CH11'},{...head,status:'Active'}];
 const {token}=await run('test',{server:'sql.example.test',port:1433,auth:'windows',database:'hr'});
 await run('columns',{id:-1,token});
 await run('confirm',{token:(await run('preview',{token})).token});
 assert.equal(row().password_hash,null);
 db.exec("UPDATE members SET password_hash='personal' WHERE employee_code='EMP1'");
 data.rows[0].status='Inactive';
 await run('sync');
 assert.ok(data.linked.includes('EMP1'));
 assert.equal(row().enabled,0);
 assert.equal(row().password_hash,null);
 assert.deepEqual(data.revoked,[row().email]);
});

test('approval priority and transfer keep permissions, identity, password and history',async t=>{
 const {db,data,preview,run,row}=make(t);
 const p=await preview();
 assert.equal(p.summary.added,2);
 assert.equal(row(),undefined);
 await run('confirm',{token:p.token});
 assert(!JSON.stringify(await run('status')).includes('private-value'));
 const id=row().person_id;
 const route=()=>JSON.parse(db.prepare("SELECT route FROM staff_routes WHERE employee_code='EMP1'").get().route);
 assert.deepEqual(route(),['h1@chandansteel.net']);
 db.exec("INSERT INTO departments(plant,name,approvers) VALUES(11,'Production','[]')");
 assert.deepEqual(route(),['h1@chandansteel.net']);
 db.prepare("UPDATE members SET approvers=?,coordinator=1,password_hash='personal' WHERE employee_code='EMP1'").run('["override@example.test"]');
 assert.deepEqual(route(),['override@example.test']);
 data.rows[0].branch='CH12';
 await run('sync');
 assert.equal(row().plant,12);
 assert.equal(row().person_id,id);
 assert.equal(row().password_hash,'personal');
 assert.equal(row().coordinator,1);
 assert.deepEqual(route(),['override@example.test']);
 assert.equal((await run('sync')).summary.unchanged,2);
});

test('missing rows, failed reads and invalid statuses preserve access, leaving disables, rehire requires manual activation',async t=>{
 const {db,service,data,confirm,run,row}=make(t);
 await confirm();
 data.rows=[head];
 assert.equal((await run('sync')).summary.missing,1);
 assert.equal(row().enabled,1);
 data.rows=[head,{...employee,status:'unknown'}];
 assert.equal((await run('sync')).blocked,true);
 data.offline=true;
 await assert.rejects(run('sync'));
 assert.equal(row().enabled,1);
 data.offline=false;
 data.rows=[head,{...employee,leaving:'2020-01-01'}];
 await run('schedule',{minutes:15,auto:true});
 db.exec('UPDATE hrms_config SET next_at=0');
 await service.tick();
 assert.equal(row().enabled,0);
 assert.equal(data.revoked.length,1);
 data.rows=[head,employee];
 await run('sync');
 assert.equal(row().hr_active,1);
 assert.equal(row().enabled,0);
});

test('duplicate codes and stale previews cannot replace the current roster',async t=>{
 const {db,data,confirm,preview,run,row}=make(t);
 await confirm();
 data.rows.push({...employee,code:'emp1'});
 assert.equal((await run('sync')).blocked,true);
 data.rows.pop();
 const {token}=await preview();
 db.exec("UPDATE members SET name='Manually edited' WHERE employee_code='EMP1'");
 await assert.rejects(run('confirm',{token}),/Roster changed/);
 assert.equal(row().name,'Manually edited');
 db.exec("CREATE TRIGGER abort_run BEFORE UPDATE ON members WHEN NEW.employee_code='H1' BEGIN SELECT RAISE(ABORT,'test'); END");
 data.rows[1].name='new name';
 await assert.rejects(run('sync'));
 assert.equal(row().name,'Manually edited');
});

test('Merged branches stay in CH06, CH10 and CH12 across repeat HRMS syncs',async t=>{
 const {run,data,db}=make(t);
 db.exec("INSERT INTO plant_names(plant,name) VALUES(10,'3/16 NSTP'),(6,'3/15 ANGLE & FLAT BAR'); UPDATE plant_names SET name='3/22 MUMBAI OFFICE' WHERE plant=12");
 data.rows=['3/19 COMMON SERVICE GROUP','4/30 Common_Service_Group','3/16 NSTP','2/2 Head Office','3/11 HEAD OFFICE','3/22 MUMBAI OFFICE','4/27 Seamless Tubes & Pipes','2/3 Unnamed','4/26 Angle_Flatbar','3/15 ANGLE & FLAT BAR']
   .map((branch,i)=>({...employee,branch,code:'EMP'+i,manager:''}));
 const {token}=await run('test',{server:'sql.example.test',port:1433,auth:'windows',database:'hr'});
 const {branches}=await run('columns',{token,id:-1});
 assert.deepEqual(branches,[{name:'3/16 NSTP',count:5},{name:'3/22 MUMBAI OFFICE',count:3},{name:'3/15 ANGLE & FLAT BAR',count:2}]);
 const plan=await run('preview',{token,branches:[]});
 assert.equal(plan.errorCount,0);
 await run('confirm',{token:plan.token});
 assert.deepEqual(db.prepare('SELECT plant FROM members ORDER BY employee_code').all().map(m=>m.plant),[10,10,10,12,12,12,10,10,6,6]);
 assert.equal((await run('sync')).summary.unchanged,10);
});
