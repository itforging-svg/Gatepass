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
   hashPassword:async()=>'placeholder',forgetSessions:e=>data.revoked.push(e),
   connector:async({action,connection})=>{
     if(data.offline)throw Error('offline');
     if(action==='test')return {views:[{id:41,schema:'dbo',name:'Roster'}],account:'test',sealed:'private-value'};
     if(action==='columns')return {columns:Object.values(mapping)};
     assert.deepEqual(connection.mapping,mapping);
     return {rows:data.rows};
   }
 });
 const run=(action,body={})=>service.request({action,...body},'test');
 const preview=async()=>{
   const {token}=await run('test',{server:'sql.example.test',port:1433,auth:'sql',database:'hr',username:'reader',password:'example'});
   await run('columns',{id:41,token});
   return run('preview',{token,mapping,active:'Active,1',inactive:'Inactive,0',branches:[{name:'Forge',plant:11}]});
 };
 const confirm=async()=>run('confirm',{token:(await preview()).token});
 const row=()=>db.prepare("SELECT * FROM hrms_members WHERE employee_code='EMP1'").get();
 return {db,service,data,preview,confirm,run,row};
}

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
 assert.deepEqual(route(),[]);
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