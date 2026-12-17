// Only encode fields visible on the printed pass. Never send the roster to a QR service.
function passQrText(p,number,plant,status,decisions,printedAt){
 const clean=value=>String(value??'').replace(/[\s\u0000-\u001f\u007f]+/g,' ').trim();
 const time=t=>t?local(t).replace('T',' '):'Not recorded';
 const lines=[
   'Chandan Steel | '+number,
   'Plant: '+clean(plant),
   'Pass date: '+p.pass_date,
   'Employee code: '+clean(p.employee_code),
   'Name: '+clean(p.name),
   'Dept: '+clean(p.department),
   'Expected return: '+time(p.due),
   'Status at print: '+clean(status),
   'Printed: '+time(printedAt)+' IST',
   'Out: '+time(p.out_at)+' | In: '+time(p.in_at)
 ];
 const approval=e=>(e.stage==='authorization'?'Authorization by: ':e.stage==='hod'?'HOD stage approved by: ':'Approved by: ')+(clean(e.actor)||'Unknown')+' at '+time(e.time);
 const footer='All times IST. Check live status at gate.';
 const entries=decisions.length?decisions.map(approval):['No approval recorded'];
 const text=[...lines,...entries,footer].join('\n');
 // Keep large approval histories readable at the fixed physical size.
 if(decisions.length>1&&new TextEncoder().encode(text).length>850){
   return [...lines,decisions.length+' approvals (latest shown)',entries.at(-1),footer].join('\n');
 }
 return text;
}

function passQrSvg(text){
 qrcode.stringToBytes=s=>Array.from(new TextEncoder().encode(s));
 const qr=qrcode(0,'M');
 qr.addData(text,'Byte');
 qr.make();
 return qr.createSvgTag({cellSize:1,margin:4,scalable:true,title:'Gate pass details at print time'});
}
