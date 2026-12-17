import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

async function setup(t){
 const f=fixture();
 t.after(()=>f.db.close());
 for(const [code,role] of [['EMP','Employee'],['A','HOD'],['B','HOD'],['MAN','Employee'],['X','Employee'],['Y','Employee'],['G','Gate']]){
   await f.assign(code,role,{plant:code==='Y'?2:1});
   await f.call(code,'session');
 }
 const rule=(mode,...codes)=>({mode,addresses:codes.map(f.email)});
 const find=async(code,id)=>(await f.call(code,'passes')).find(p=>p.id===id);
 const act=(code,id,stage,status=200,action='approve')=>f.call(code,'action',{id,stage,action,reason:'Sample'},status);
 const pair=rule('any','A','B');
 await f.manage('authorization',{plant:1,fallback:pair,authorization:pair});
 return {...f,act,rule,find};
}

test('Two OR stages require two decisions and block replay, premature exits and self-approval',async t=>{
 const f=await setup(t);
 const {id}=await f.request('EMP');
 await f.act('B',id,'authorization',409);
 await f.act('A',id,'hod');
 assert.equal((await f.find('B',id)).stage,'authorization');
 await f.act('A',id,'hod',409);
 await f.act('G',id,null,409,'exit');
 await f.call('superadmin','manage/super-pass',{id,status:'Pending',action:'approve',reason:'test'},409);
 await f.act('A',id,'authorization');
 await f.act('B',id,'authorization',409);
 const p=await f.find('EMP',id);
 assert.equal(p.status,'Approved');
 assert.deepEqual(p.history.slice(1).map(e=>e.stage),['hod','authorization']);
 await f.act('G',id,null,200,'exit');
 await f.act('G',id,null,200,'return');
 const own=await f.request('A');
 await f.act('A',own.id,'hod',409);
 await f.act('B',own.id,'hod');
 await f.act('A',own.id,'authorization',409);
 await f.act('B',own.id,'authorization');
});

test('Reporting manager before department, ordered employee authorization, inheritance and rejection',async t=>{
 const f=await setup(t);
 await f.manage('department',{plant:1,name:'QA',approvers:[f.email('B')],authorization:f.rule('ordered','X','Y')});
 const fallback=await f.request('EMP');
 assert.equal((await f.find('B',fallback.id)).canDecide,true);
 assert.equal(await f.find('A',fallback.id),undefined);
 f.db.prepare('INSERT INTO hrms_links(email,manager_email,active,last_seen) VALUES(?,?,1,1)').run(f.email('EMP'),f.email('MAN'));
 const {id}=await f.request('EMP');
 assert.equal((await f.find('MAN',id)).canDecide,true);
 assert.equal(await f.find('X',id),undefined);
 await f.act('B',id,'hod',409);
 await f.act('MAN',id,'hod');
 assert.equal((await f.find('X',id)).canDecide,true);
 await f.act('Y',id,'authorization',409);
 await f.act('X',id,'authorization');
 await f.act('Y',id,'authorization');
 assert.equal((await f.find('EMP',id)).status,'Approved');
 const personal=authorization=>f.assign('EMP','Employee',{currentEmail:f.email('EMP'),approvers:[f.email('A')],authorization});
 await personal(f.rule('any','Y','X'));
 const next=await f.request('EMP');
 await f.act('A',next.id,'hod');
 await f.act('Y',next.id,'authorization',200,'reject');
 assert.equal((await f.find('EMP',next.id)).status,'Rejected');
 await personal(f.rule('off'));
 const last=await f.request('EMP');
 await f.act('A',last.id,'hod');
 assert.equal((await f.find('EMP',last.id)).status,'Approved');
});

test('Superadmin HOD approval remains a separate step, disabled authorizers cannot act, unassigned staff get no access',async t=>{
 const f=await setup(t);
 const {id}=await f.request('EMP');
 await f.call('superadmin','manage/super-pass',{id,status:'Pending',action:'approve',reason:'Covering HOD'});
 assert.equal((await f.find('EMP',id)).stage,'authorization');
 await f.act('X',id,'authorization',409);
 await f.manage('disable',{email:f.email('A')});
 await f.act('A',id,'authorization',403);
 await f.act('B',id,'authorization');
 assert.equal((await f.find('EMP',id)).status,'Approved');
});
