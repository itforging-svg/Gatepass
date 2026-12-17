import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture} from './fixture.mjs';

test('Only standalone Superadmin can submit, finish HOD approvals, move and soft-delete a pass',async t=>{
 const f=fixture();
 t.after(()=>f.db.close());
 await f.assign('H1','HOD');
 await f.assign('H2','HOD');
 await f.assign('EMP','Employee',{approvers:[f.email('H1'),f.email('H2')]});
 await f.call('EMP','session');
 const path='manage/super-pass';
 const act=(body,status=200)=>f.call('superadmin',path,body,status);
 const data={action:'create',plant:1,code:'EMP',key:randomUUID(),reason:'Example',
   date:new Date(Date.now()+19800000).toISOString().slice(0,10),due:Date.now()+3600000};
 for(const who of ['EMP','admin','corrector'])await f.call(who,path,data,403);
 const {id}=await act(data);
 assert.equal((await act(data)).id,id);
 const [pending]=await f.call('EMP','passes');
 assert.equal(pending.steps.length,2);
 assert.equal(pending.history[0].actor,'cslsuperadmin');
 await act({action:'exit',status:'Pending',id},409);
 await act({action:'approve',status:'Pending',id,reason:'Covering both HODs'});
 const [approved]=await f.manage('passes');
 assert.equal(approved.status,'Approved');
 assert.equal(approved.history.at(-1).actor,'cslsuperadmin');
 await act({action:'approve',status:'Pending',id,reason:'replay'},409);
 await act({action:'exit',status:'Approved',id});
 await act({action:'return',status:'Out',id});
 await act({action:'delete',status:'Returned',id,reason:'Incorrect employee'});
 for(const who of ['EMP','admin','corrector'])await f.call(who,path,{action:'delete',status:'Returned',id,reason:'attempt'},403);
 assert.equal((await f.manage('passes')).length,0);
 assert.equal((await f.call('EMP','passes')).length,0);
 assert.equal((await f.call('superadmin','export',{page:'Pass register'})).rows.length,0);
 const deleted=f.db.prepare('SELECT * FROM passes WHERE id=?').get(id);
 assert.equal(deleted.status,'Deleted');
 assert.ok(deleted.out_at&&deleted.in_at);
 assert.equal(JSON.parse(deleted.history).at(-1).previousStatus,'Returned');
 assert.equal(f.db.prepare("SELECT count(*) n FROM security_events WHERE action LIKE 'pass.%'").get().n,5);
});

test('Restoration respects old dates, open exits and admin permissions',async t=>{
 const f=fixture();
 t.after(()=>f.db.close());
 await f.assign('TEST');
 await f.call('TEST','session');
 const first=await f.request('TEST');
 const second=await f.request('TEST');
 const restore=id=>({id,status:'Deleted',action:'restore',reason:'Corrected deletion'});
 const deleted=(id,previousStatus)=>f.db.prepare("UPDATE passes SET pass_date='2025-01-01',status='Deleted',history=? WHERE id=?")
   .run(JSON.stringify([{actor:'Requester'},{actor:'Admin',previousStatus,note:'Test deletion'}]),id);
 deleted(first.id,'Approved');
 deleted(second.id,'Out');
 await f.manage('deleted',undefined,403);
 await f.manage('super-pass',restore(first.id),403);
 assert.equal((await f.call('superadmin','manage/deleted')).length,2);
 await f.call('superadmin','manage/super-pass',restore(first.id));
 assert.equal((await f.manage('passes'))[0].status,'Expired');
 await f.call('superadmin','manage/super-pass',restore(first.id),409);
 f.db.prepare("UPDATE passes SET status='Out' WHERE id=?").run(first.id);
 await f.call('superadmin','manage/super-pass',restore(second.id),409);
 assert.equal((await f.call('superadmin','manage/deleted')).length,1);
 assert.equal(f.db.prepare("SELECT count(*) n FROM security_events WHERE action='pass.restore'").get().n,1);
});
