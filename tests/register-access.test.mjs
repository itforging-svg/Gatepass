import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import worker from '../dist/server/index.js';

test('plant register grants are isolated from operational access',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const folder=new URL('../drizzle/',import.meta.url);
 for(const name of readdirSync(folder).filter(n=>n.endsWith('.sql')).sort())db.exec(readFileSync(new URL(name,folder),'utf8'));
 db.exec("INSERT INTO plant_names(plant,name) VALUES(1,'3/13 A'),(2,'4/24 B'),(3,'C')");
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

 const plants=(await call('admin','session')).plants;
 assert.equal(plants[0].name,'A');
 assert.equal(plants[0].branchKey,'3/13');
 const create=(code,role,plant,readPlants=[],status=200,edit=false)=>call('admin','manage/member',{
   code,name:code,plant,department:'Unit '+code,role,readPlants,currentEmail:edit?email(code):null
 },status);
 const ids=[];
 for(const plant of [1,2,3]){
   const who='emp'+plant;
   await create(who,'Employee',plant);
   await call(who,'session');
   ids.push((await call(who,'passes',{date:new Date(Date.now()+19800000).toISOString().slice(0,10),
     due:Date.now()+3600000,key:crypto.randomUUID(),reason:'Private'})).id);
 }
 for(const [who,role] of [['reader','HR'],['head','HOD']]){
   await create(who,role,3,[1,2]);
   const profile=(await call(who,'session')).member;
   assert.deepEqual(profile.readPlants,[1,2]);
   const passes=await call(who,'passes');
   assert.deepEqual(passes.map(p=>p.id).sort(),ids.slice(0,2));
   for(const p of passes){
     assert.equal(p.readOnly,true);
     assert.equal(p.canDecide,false);
     assert.equal(p.reason,undefined);
     for(const action of ['approve','reject','exit','return','cancel']){
       const status=action==='cancel'||role==='HOD'&&['approve','reject'].includes(action)?409:403;
       await call(who,'action',{id:p.id,action,reason:'Test'},status);
     }
   }
   await create(who,role,3,[],200,true);
   assert.equal((await call(who,'passes')).length,0);
 }
 await create('ordinary','Employee',1,[2],400);
 await create('gate','Gate',1,[2],400);
 await create('reader','HR',3,[1,2],200,true);
 await call('admin','manage/plant-status',{plant:1,enabled:false});
 assert.deepEqual((await call('reader','passes')).map(p=>p.id),[ids[1]]);
});