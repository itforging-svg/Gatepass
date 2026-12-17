// Plant-scoped, insert-only Excel and CSV import for administrators.
function saveRosterCsv(filename,rows){
 const cell=value=>{
   let text=String(value);
   if(/^[=+@\-\t\r]/.test(text))text="'"+text;
   return '"'+text.replaceAll('"','""')+'"';
 };
 const data=rows.map(row=>row.map(cell).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\uFEFF',data,'\r\n'],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');
 link.href=url;link.download=filename;link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function openBulk(){
 const location=session.plants.find(p=>p.id===plant&&p.enabled);
 if(!session.manager||!location)return;
 const label=plantLabel(location);
 modal('Bulk upload',`<section id="bulk">
   <div class="import-target"><div><small>Destination plant</small><h3>${esc(label)}</h3></div>
     <div class="templates">${button('Excel template','template')}${button('CSV template','csv-template','rowlink')}</div></div>
   <div id="import-choose">
     <p>Use <b>${esc(location.name)}</b> in Branch Name for every employee. Put the headings on the first visible sheet.</p>
     <details><summary>Columns and roles</summary>
       <p>${employeeHeadings.join(' · ')}</p>
       <p>Format Employee Code and Enroll No as text to preserve zeros. Use an Excel date or DD-MM-YYYY for Joining Date.</p>
       <p><b>Role</b> accepts Employee, Coordinator, HOD, Gate or Worker. Workers have no login.</p>
       <p>Grade, Shop Floor and HOD IDs are optional extra columns. Without HOD IDs, department approvals apply.</p>
     </details>
     <label>Employee file<input id="roster-file" type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" aria-describedby="csv-help"></label>
     <small id="csv-help">Up to 500 people per file. Excel (.xlsx) up to 2 MB or CSV UTF-8 up to 256 KB.</small>
     <p class="hint">Only new records will be added. ${loginInfo.local?loginInfo.starter?'New staff can change the default password after signing in.':'Issue a separate activation code to each verified employee through Manage.':'Grant Site access separately.'}</p>
     <div id="import-history"></div>
   </div>
   <div id="import-preview" hidden></div>
   <div role="status" id="import-status"></div>
   <div class="actions">${button('Cancel','close')}${button('Choose another file','reselect')}${button('Preview upload','preview','primary')}${button('Import','confirm-upload','primary')}</div>
 </section>`);
 const dialog=$('dialog'),root=$('bulk'),file=$('roster-file'),preview=$('import-preview');
 const find=act=>root.querySelector('[data-act="'+act+'"]');
 const status=$('import-status'),error=$('error'),choose=$('import-choose');
 const next=find('preview'),confirm=find('confirm-upload'),again=find('reselect');
 const history=()=>api('manage/import?plant='+location.id);
 let csv='',report=null,busy=false;
 const alive=()=>root.isConnected&&dialog.open;
 const cancel=e=>{if(busy)e.preventDefault()};
 dialog.addEventListener('cancel',cancel);
 dialog.addEventListener('close',()=>{
   dialog.removeEventListener('cancel',cancel);
   root.remove();
 },{once:true});
 history().then(({recent})=>{
   if(!alive()||!recent.length)return;
   $('import-history').innerHTML='<details><summary>Recent uploads</summary>'+recent.map(item=>
     '<p>'+when(item.imported_at)+' IST · '+item.records+' added · '+item.logins+' with login</p>').join('')+'</details>';
 }).catch(()=>{});
 function update(){
   const reviewing=Boolean(report);
   choose.hidden=next.hidden=reviewing;
   preview.hidden=again.hidden=!reviewing;
   confirm.hidden=!reviewing||Boolean(report.invalid);
   find('close').hidden=reviewing&&!report.invalid;
   for(const el of dialog.querySelectorAll('button,input'))el.disabled=busy;
   next.disabled=busy||!file.files.length;
   dialog.setAttribute('aria-busy',String(busy));
 }
 file.onchange=()=>{error.textContent='';update()};
 function showReport(){
   const {rows,invalid,logins}=report;
   const shown=invalid?rows.filter(r=>r.errors.length):rows;
   const counts=logins+' with login · '+(rows.length-logins)+' without login';
   const summary=invalid?invalid+' of '+rows.length+' rows need correction':rows.length+' ready to add';
   const sub=v=>v?'<small class="sub">'+esc(v)+'</small>':'';
   const tableRows=shown.map(r=>{
     const identity='<td>'+r.line+'</td><td><strong>'+esc(r.name||'—')+'</strong>'+sub(r.code)+'</td>';
     if(invalid)return '<tr>'+identity+'<td class="warn">'+esc(r.errors.join(' '))+'</td></tr>';
     const department='<td>'+esc(r.department)+sub(r.designation)+sub(r.grade)+'</td>';
     const chain=r.heads.join(' → ');
     const access='<td>'+esc(r.role)+(r.shop==='yes'?' · Shop floor':'')+(r.master?sub(chain):'')+'</td>';
     const last=r.master?esc(r.enroll_no||'—')+sub(r.joining_date):esc(chain||(r.role==='Gate'?'—':'Department'));
     return '<tr>'+identity+department+access+'<td>'+last+'</td></tr>';
   });
   preview.innerHTML='<h3>'+summary+'</h3><p>'+(invalid?'No changes saved. Fix these rows in the original file and upload it again.':counts)+'</p>'+
    (invalid?button('Download errors','issues','rowlink'):'')+
    table(invalid?['Row','Person','Issue']:['Row','Person','Department','Role',rows[0].master?'Enroll No / Joined':'Approval'],tableRows,'');
   confirm.textContent='Import '+rows.length+' to '+location.code;
   dialog.scrollTop=0;
 }
 root.addEventListener('click',async event=>{
   const action=event.target.closest('button')?.dataset.act;
   if(!action||busy||action==='close')return;
   if(action==='template'){downloadEmployeeWorkbook(location);return}
   if(action==='csv-template'){
     saveRosterCsv(location.code+'-employees.csv',[employeeHeadings,['','',location.name,'','','','','Employee']]);return;
   }
   if(action==='issues'){
     saveRosterCsv(location.code+'-errors.csv',[['Row','Employee Code','Issue'],...report.rows.filter(r=>r.errors.length).map(r=>[r.line,r.code,r.errors.join(' ')])]);return;
   }
   error.textContent='';
   if(action==='reselect'){
     file.value='';csv='';report=null;preview.replaceChildren();update();file.focus();return;
   }
   let timer;
   try{
     busy=true;update();
     if(action==='preview'){
       const selected=file.files[0];
       const excel=/\.xlsx$/i.test(selected?.name);
       if(!selected||(!excel&&!/\.csv$/i.test(selected.name))||selected.size>(excel?2097152:262144))
         throw Error('Choose a .xlsx file up to 2 MB or a .csv file up to 256 KB.');
       status.textContent='Checking employee codes, branches and assignments…';
       const bytes=await selected.arrayBuffer();
       if(excel)csv=workbookToCsv(bytes);
       else {
         try{csv=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
         catch{throw Error('Save the file as CSV UTF-8 in Excel and try again.')}
       }
       report=await api('manage/import',{action,plant:location.id,csv});
       if(alive())showReport();
     }else if(action==='confirm-upload'&&report?.signature){
       status.textContent='Preparing '+report.rows.length+' records. Keep this window open.';
       timer=setInterval(async()=>{
         try{
           const {progress}=await history();
           if(alive()&&busy&&progress)status.textContent='Prepared '+progress.done+' of '+progress.total+' records. Keep this window open.';
         }catch{}
       },1000);
       const result=await api('manage/import',{action:'confirm',plant:location.id,csv,signature:report.signature});
       if(!alive())return;
       dialog.close();
       plant=location.id;
       await refresh();
       if(session?.manager)notice(result.count+' added to '+location.code+' · '+result.logins+' with login');
     }
   }catch(e){
     error.textContent=e.message;error.scrollIntoView({block:'nearest'});
   }finally{
     clearInterval(timer);busy=false;status.textContent='';
     if(alive()){update();if(report&&!error.textContent)(report.invalid?again:confirm).focus({preventScroll:true})}
   }
 });
 update();
}
