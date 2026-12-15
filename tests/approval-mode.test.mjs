import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import worker from '../dist/server/index.js';

test('personal OR, ordered AND, delegated requests and final decisions',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const folder=new URL('../drizzle/',import.meta.url);
 for(const name of readdirSync(folder).filter(n=>n.endsWith('.sql')).sort())db.exec(readFileSync(new URL(name,folder),'utf8'));
 db.exec("INSERT INTO plant_names(plant,name) VALUES(1,'A'),(2,'B')");
 const DB={prepare(q){
   const stmt=db.prepare(q);
   let args=[];
   return {bind(...a){args=a;return this},first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})};
 }};
 const email=code=>code+'@chandansteel.net';
 const origin='http://localhost',proof='a'.repeat(64);
 async function call(code,path,body,status=200){
   const headers={'oai-authenticated-user-email':email(code),'oai-authenticated-user-id':'local:'+email(code),
     'X-Gate-Mode':code==='admin'?'admin':'staff','X-Gate-Admin':proof,'Content-Type':'application/json',origin};
   const res=await worker.fetch(new Request(origin+'/api/'+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)}),{DB,ACCESS_MANAGER_EMAIL:email('admin')});
   const result=await res.json();
   assert.equal(res.status,status,path+' '+(result.error||''));
   return result;
 }
 await call('admin','admin/setup',{proof,salt:'b'.repeat(32)});
 const employee={code:'E',name:'Employee',plant:1,department:'Sales',role:'Employee'};
 for(const code of ['e','first','second','other']){
   await call('admin','manage/member',code==='e'?employee:{...employee,code,name:code,role:'HOD',plant:code==='second'?2:1});
   await call(code,'session');
 }
 const rule=approvalMode=>call('admin','manage/member',{...employee,currentEmail:email('e'),approvalMode,approvers:[email('first'),email('second')]});
 const request=async (by='e')=>(await call(by,'passes',{date:new Date(Date.now()+19800000).toISOString().slice(0,10),
   due:Date.now()+3600000,key:crypto.randomUUID(),reason:'Test',...(by==='e'?{}:{workerCode:'E',workerPlant:1})})).id;
 const find=async (code,id)=>(await call(code,'passes')).find(p=>p.id===id);
 const act=(code,id,status=200,action='approve')=>call(code,'action',{id,action,reason:'Test'},status);
 const department=(approvalMode,status=200)=>call('admin','manage/department',{
   plant:1,name:'Sales',approvalMode,approvers:[email('first'),email('second')]
 },status);
 await department('invalid',400);
 await department('any');
 const [mapping]=await call('admin','manage/departments');
 assert.deepEqual(JSON.parse(mapping.approvers),{any:[email('first'),email('second')]});
 for(const who of ['first','second']){
   const pass=await request();
   for(const h of ['first','second'])assert.equal((await find(h,pass)).canDecide,true);
   await act(who,pass);
   assert.equal((await find('e',pass)).status,'Approved');
   await act(who==='first'?'second':'first',pass,409);
 }
 const rejected=await request();
 await act('second',rejected,200,'reject');
 await act('first',rejected,409);
 assert.equal((await find('e',rejected)).status,'Rejected');
 await department('ordered');
 const ordered=await request();
 await act('second',ordered,409);
 await act('first',ordered);
 assert.equal((await find('e',ordered)).status,'Pending');
 await act('second',ordered);
 assert.equal((await find('e',ordered)).status,'Approved');
 // The individual OR overrides department AND, and vice versa below.
 await rule('any');
 for(const who of ['first','second']){
   const id=await request();
   for(const h of ['first','second']){
     const pass=await find(h,id);
     assert.equal(pass.canDecide,true);
     assert.equal(pass.steps[0].name,'first OR second');
   }
   await act('other',id,409);
   await act(who,id);
   assert.equal((await find('e',id)).status,'Approved');
   await act(who==='first'?'second':'first',id,409);
 }
 const delegated=await request('first');
 await act('first',delegated,409);
 await act('second',delegated,200,'reject');
 assert.equal((await find('e',delegated)).status,'Rejected');
 await department('any');
 await rule('ordered');
 const id=await request();
 await act('second',id,409);
 await act('first',id);
 assert.equal((await find('e',id)).status,'Pending');
 await act('second',id);
 assert.equal((await find('e',id)).status,'Approved');
});
