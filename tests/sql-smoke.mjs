import worker from '../dist/server/index.js';
import {workerDb} from '../scripts/gatepass-db.mjs';
import {createHrms} from '../scripts/hrms.mjs';
import assert from 'node:assert/strict';

// Runs only inside a migration dry run. The caller always rolls back.
export async function smoke(db){
 const owner='test-owner@example.test',origin='http://localhost';
 const env={DB:workerDb(db),ACCESS_MANAGER_EMAIL:owner,localAuth:{defaultPassword:"123456",hashPassword:async()=>'test',forgetSessions:()=>{}}};
 const proof='a'.repeat(64);
 async function call(who,path,body){
   const email=who==='admin'?owner:who+'@chandansteel.net';
   const headers={origin,'Content-Type':'application/json','X-Gate-Admin':proof,'X-Gate-Mode':who==='admin'?'admin':'staff',
    'oai-authenticated-user-email':email,'oai-authenticated-user-id':'local:'+email};
   const res=await worker.fetch(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)}),env);
   const data=await res.json();
   if(!res.ok)throw Error(path+' '+res.status+' '+data.error);
   return data;
 }
 const admin=(path,b)=>call('admin','manage/'+path,b);
 await call('admin','admin/setup',{proof,salt:'f'.repeat(32)});
 await call('admin','session');
 const {plant}=await admin('plant',{name:'SQL TEST PLANT',create:true});
 await admin('plant',{name:'SQL TEST RENAMED',plant});
 for(const [role,code] of [['Employee','test_e'],['HOD','test_h'],['Gate','test_g']]){
   await admin('member',{plant,department:'QA',name:'SQL Test',code,role});
   await call(code,'session');
 }
 await admin('department',{plant,name:'QA',approvers:['test_h@chandansteel.net']});
 await admin('members');
 await call('test_h','workers');
 const {id}=await call('test_e','passes',{date:new Date(Date.now()+19800000).toISOString().slice(0,10),due:Date.now()+3600000,key:crypto.randomUUID(),reason:'test'});
 await call('test_h','passes');
 for(const action of ['approve','exit','return'])await call(action==='approve'?'test_h':'test_g','action',{id,action});
 const row=await db.prepare('SELECT * FROM passes WHERE id=?').get(id);
 assert.equal(row.status,'Returned');
 assert.equal(JSON.parse(row.history).length,4);
 assert.equal(typeof row.out_at,'number');
 await admin('passes');
 console.log('SQL approval and movement flow verified');
 const svc=createHrms({...db,transaction:fn=>fn(db)},{hashPassword:async()=>'test',forgetSessions:()=>{},
   connector:async({action})=>action==='test'?{views:[]}:action==='columns'?{branches:[]}:{rows:[{name:'Test',code:'SQL_TEST_NEW',department:'Test',status:'Active',branch:'CH01'}]}});
 const req=(action,body={})=>svc.request({action,...body},owner);
 await req('status');
 const {token}=await req('test',{server:'test',port:1433,database:'test',auth:'windows'});
 await req('columns',{token,id:-1});
 const preview=await req('preview',{token});
 await req('confirm',{token:preview.token});
 assert.equal((await db.prepare("SELECT hr_active FROM hrms_members WHERE employee_code='SQL_TEST_NEW'").get()).hr_active,1);
 console.log('SQL HRMS transaction verified');
}