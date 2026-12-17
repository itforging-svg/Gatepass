import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import qrcode from 'qrcode-generator';

const source=readFileSync(new URL('../src/pass-qr.js',import.meta.url),'utf8');
const {passQrText,passQrSvg}=runInNewContext(source+'\n({passQrText,passQrSvg})',{
  TextEncoder,qrcode,local:t=>new Date(t+19800000).toISOString().slice(0,16)
});
const time=Date.parse('2026-12-16T10:00:00Z');
const pass={name:'आशा पाटील',employee_code:'DEMO001',department:'Maintenance',pass_date:'2026-12-16',due:time,reason:'Private reason'};
const render=(decisions,row=pass)=>passQrText(row,'GP-11-00152','CH11 · FORGING',decisions.length?'APPROVED':'PENDING',decisions,time);

test('offline QR includes approval times in IST and excludes private fields',()=>{
 const text=render([{actor:'One',time:time-60000,email:'one@example.test'},{actor:'Two',time,note:'Private note'}]);
 for(const detail of ['GP-11-00152','CH11 · FORGING',pass.name,pass.department,pass.employee_code,
   'Expected return: 2026-12-16 15:30','Approved by: One at 2026-12-16 15:29','Approved by: Two at 2026-12-16 15:30']){
   assert.ok(text.includes(detail));
 }
 assert.doesNotMatch(text,/Private|@example/);
 assert.match(passQrSvg(text),/^<svg/);
});

test('pending, returned and long approval histories have unambiguous summaries',()=>{
 assert.match(render([]),/PENDING[\s\S]*No approval recorded/);
 const decisions=Array.from({length:40},(_,i)=>({actor:'Approver '+i,time}));
 const text=passQrText({...pass,out_at:time-60000,in_at:time},'GP-11-00152','CH11','RETURNED',decisions,time);
 assert.match(text,/Out: 2026-12-16 15:29 \| In: 2026-12-16 15:30/);
 assert.match(text,/40 approvals \(latest shown\)\nApproved by: Approver 39/);
 assert.match(passQrSvg(text),/^<svg/);
});
