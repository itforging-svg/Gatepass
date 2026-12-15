const hrColumns=[
 ['code','Employee code','EmployeeCode,EmpCode,EmployeeID,EmpID'],
 ['name','Employee full name','EmployeeFullName,FullName,EmployeeName,EmpName'],
 ['branch','Branch name or code','BranchName,BranchCode,PlantCode,Plant,Branch'],
 ['department','Department','Department,DepartmentName,DeptName'],
 ['manager','Manager employee code','ReportingManagerCode,ManagerCode,ReportingTo,ManagerID,ReportingManager'],
 ['status','Employment status','EmploymentStatus,EmployeeStatus,IsActive,Status'],
 ['designation','Designation','Designation,JobTitle'],
 ['joining_date','Joining date','JoiningDate,DateOfJoining,DOJ'],
 ['enroll_no','Enroll No','EnrollNo,EnrollmentNo'],
 ['grade','Grade','Grade'],
 ['leaving','Leaving date','LeavingDate,DateOfLeaving,DOL']
];
async function renderHrms(){
 heading('HRMS integration','Synchronise employee records and reporting managers from SQL Server.');
 $('workspace').innerHTML='<div id="hrms"><p role="status" id="hr-msg">Loading settings…</p><div id="hr-page"></div></div>';
 const root=$('hrms'),panel=$('hr-page'),msg=$('hr-msg');
 const call=(action,body={})=>api('manage/hrms',{action,...body});
 const btn=(id,label,cls='secondary')=>'<button type="button" data-hr="'+id+'" class="'+cls+'">'+label+'</button>';
 const savedDate=t=>t?esc(when(t))+' IST':'Never';
 const box=(title,html)=>'<section class="panel hr-box"><h2>'+title+'</h2>'+html+'</section>';
 const note=t=>'<p class="small-note">'+t+'</p>';
 const rows=items=>items.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.message)+'</td></tr>');
 const issues=items=>'<div class="hr-list">'+table(['Employee code','Details'],rows(items),'')+'</div>';
 const inputField=(name,label,value='',extra='')=>'<label>'+label+'<input name="'+name+'" value="'+esc(value)+'" '+extra+'></label>';
 const values=id=>Object.fromEntries(new FormData($(id)));
 const screen=(text,bad=false)=>{
   msg.textContent=text;msg.className=bad?'error':'hint';
   if(text&&bad)msg.scrollIntoView({block:'nearest'});
 };
 let state,saved,token,views,previewToken,running=false;
 function dashboard(){
   const runs=state.runs.map((r,i)=>{
     const n=r.summary;
     return '<tr><td>'+savedDate(r.started)+'<small class="sub">'+esc(r.source)+'</small></td><td>'+badge(r.status)+'</td><td>'+
       (r.status==='Success'?n.added+' new · '+n.updated+' updated · '+n.disabled+' disabled · '+n.missing+' missing':'No changes')+
       '</td><td>'+(r.details.length?btn('run-'+i,'Review ('+r.details.length+')','rowlink'):'—')+'</td></tr>';
   });
   panel.innerHTML=box('Employee directory',
    '<div class="hr-line"><div><strong>'+esc(saved.server+' · '+saved.database)+'</strong><p>'+esc(saved.view.schema+'.'+saved.view.name)+' · '+(saved.auth==='sql'?'SQL Server':'Windows')+' authentication</p></div>'+badge(state.busy?'Running':state.auto?'Scheduled':'Manual')+'</div>'+
    (saved.trustServerCertificate?'<p class="hint warn">Trust server certificate is on. Server identity verification is disabled for all syncs on this connection.</p>':'')+
    '<div class="two"><div>Last successful sync<p>'+savedDate(state.last)+'</p></div><div>Next sync<p>'+(state.next?savedDate(state.next):'Automatic sync off')+'</p></div></div>'+
    '<details><summary>Saved column mapping</summary>'+table(['Gatepass','SQL Server'],hrColumns.map(([k,label])=>'<tr><td>'+esc(label)+'</td><td>'+esc(saved.mapping[k]||'—')+'</td></tr>'),'')+'</details>'+
    '<div class="hr-line">'+btn('edit','Edit connection & mapping')+btn('sync','Sync now','primary')+'</div>')+
   box('Schedule','<div class="hr-line"><label class="checkline"><input type="checkbox" id="hr-auto" '+(state.auto?'checked':'')+'>Automatic sync</label><select id="hr-interval" aria-label="Sync interval">'+
     opts([[5,'Every 5 minutes'],[15,'Every 15 minutes'],[30,'Every 30 minutes'],[60,'Hourly'],[240,'Every 4 hours'],[1440,'Daily']],state.minutes)+'</select>'+btn('schedule','Save schedule')+'</div>'+note('The local Gatepass server must be running. Missed syncs resume when it starts.'))+
   box('Sync history',table(['Time','Result','Changes','Issues'],runs,'No runs yet.'));
   if(state.busy){
     screen(state.busy.phase);
     setTimeout(()=>{if(root.isConnected&&!running)execute('load')},2500);
   }
 }
 function connect(){
   const c=saved||{};
   panel.innerHTML='<div class="hr-steps">'+['SQL Server','Column mapping','Preview'].map((v,i)=>'<span><b>'+(i+1)+'</b>'+v+'</span>').join('')+'</div>'+
    box('SQL Server connection',
     '<form id="hr-connect" class="formgrid"><div class="hr-host">'+inputField('server','Server name or IP',c.server,'required placeholder="sql.company.local" autocomplete="off"')+
     inputField('port','TCP port',c.port||1433,'type="number" required min="1" max="65535"')+'</div>'+
     '<div class="two">'+inputField('database','Database',c.database,'required maxlength="128" placeholder="HRMS"')+
     '<label>Authentication<select name="auth">'+opts([['windows','Windows authentication'],['sql','SQL Server authentication']],c.auth)+'</select></label></div>'+
     '<div class="two" id="hr-sql">'+inputField('username','Read-only login',c.username,'autocomplete="off"')+
     inputField('password','SQL password','','type="password" maxlength="128" autocomplete="new-password" placeholder="'+(c.auth==='sql'?'Leave blank to reuse saved password':'Enter password')+'"')+'</div>'+
     '<p id="hr-help" class="hint"></p>'+
     '<div><label class="checkline"><input type="checkbox" name="trustServerCertificate" aria-describedby="hr-trust-note" '+(c.trustServerCertificate===true?'checked':'')+'>Trust server certificate</label>'+
     '<p id="hr-trust-note" class="small-note">For temporary testing only. This skips server identity checks and could allow an impersonating server to receive your login.</p></div>'+
     '<div class="hr-line">'+(saved?btn('back','Cancel'):'<small>Connection encryption is always on.</small>')+btn('test','Test connection','primary')+'</div></form>'+
     '<div id="hr-view"></div>')+
     '<div id="hr-map"></div><div id="hr-preview"></div>';
   const form=$('hr-connect');
   const toggle=()=>{
     const win=form.elements.auth.value==='windows';
     $('hr-sql').hidden=win;
     form.elements.username.required=!win;
     form.elements.password.required=!win&&c.auth!=='sql';
     $('hr-help').textContent=win?'The Windows account running Gatepass needs SELECT access to the chosen view or HRMS tables.':'Use a read-only login for the selected view or HRMS tables. The Windows account running Gatepass protects the saved password.';
   };
   toggle();
   form.oninput=e=>{
     if(['server','port','database'].includes(e.target.name))form.elements.trustServerCertificate.checked=false;
     toggle();$('hr-view').replaceChildren();$('hr-map').replaceChildren();$('hr-preview').replaceChildren();screen('');
   };
   form.onsubmit=e=>{e.preventDefault();execute('test')};
 }
 function branchRow(pair={}){
   return '<div class="hr-pair"><input aria-label="HRMS branch" placeholder="HRMS branch" required value="'+esc(pair.name)+'"><select aria-label="Gatepass plant" required><option value="">Select plant</option>'+plants(pair.plant,true)+'</select>'+btn('remove','Remove','rowlink')+'</div>';
 }
 function mapForm(columns,branches){
   if(branches){
     const total=branches.reduce((sum,b)=>sum+b.count,0);
     const pairs=branches.map(b=>{
       const normalize=value=>value.trim().replace(/\s+/g,' ').toUpperCase();
       const name=normalize(b.name);
       const match=session.plants.find(p=>p.branchKey===name.split(' ')[0]||normalize(p.name)===name);
       if(match)return '<div class="hr-line"><strong>'+esc(match.name)+'</strong><span>'+b.count+' employees · '+esc(match.code)+(match.enabled?'':' (disabled, skipped)')+'</span></div>';
       const plant=saved?.branches?.find(p=>p.name===name)?.plant;
       return '<div class="hr-pair"><label>'+esc(b.name)+' · '+b.count+'<input type="hidden" value="'+esc(b.name)+'"></label>'+
         '<select aria-label="Plant for '+esc(b.name)+'" required><option value="">Select plant</option>'+plants(plant,true)+'</select></div>';
     }).join('');
     $('hr-map').innerHTML=box('All plants · '+total+' active employees',
       '<p>Matching plant names are linked automatically. Select a plant for any unmatched branch.</p>'+
       '<form id="hr-fields" class="formgrid">'+pairs+
       note('Preview only. Anyone absent from this active list keeps their existing access. Review departures separately.')+
       (total?btn('preview','Preview sync','primary'):'No active employees found.')+'</form>');
     $('hr-fields').oninput=()=>{$('hr-preview').replaceChildren();previewToken=null};
     $('hr-map').scrollIntoView({block:'start'});
     return;
   }
   const normalize=s=>s.replace(/[^a-z0-9]/gi,'').toLowerCase();
   const prev=saved||{};
   const fields=hrColumns.map(([k,label,names],i)=>{
     const match=columns.includes(prev.mapping?.[k])?prev.mapping[k]:columns.find(col=>names.split(',').map(normalize).includes(normalize(col)));
     return '<label>'+label+(i<6?' *':'')+'<select name="'+k+'" '+(i<6?'required':'')+'>'+opts([['',i<6?'Select column':'Not mapped'],...columns.map(v=>[v,v])],match||'')+'</select></label>';
   }).join('');
   $('hr-map').innerHTML=box('Column mapping','<p>Fields marked * are required. Manager codes must match employee codes. Existing roles and personal approval settings stay in Gatepass.</p>'+
     '<form id="hr-fields" class="formgrid"><div class="two">'+fields+'</div>'+
     '<fieldset><legend>Status values</legend><div class="two">'+inputField('active','Active',prev.active?.join(', ')||'Active, 1, True, A','required')+
     inputField('inactive','Inactive',prev.inactive?.join(', ')||'Inactive, 0, False, Resigned, Terminated','required')+'</div>'+
     note('Separate values with commas. A leaving date on or before today also disables access. Unknown statuses block the sync.')+'</fieldset>'+
     '<fieldset><legend>Branch mapping</legend><p>Plant names and CH codes match automatically. Map other branch names below.</p><div id="hr-pairs">'+(prev.branches||[]).map(branchRow).join('')+'</div>'+btn('branch','Add branch mapping')+'</fieldset>'+
     '<div class="hr-line">'+note('Preview does not change employee records.')+btn('preview','Preview sync','primary')+'</div></form>');
   $('hr-fields').oninput=()=>{$('hr-preview').replaceChildren();previewToken=null};
   $('hr-map').scrollIntoView({block:'start'});
 }
 function review(data){
   previewToken=data.token;
   const n=data.summary;
   const totals=[['New',n.added],['Updated',n.updated],['Disabled',n.disabled],['Unchanged',n.unchanged],['Missing',n.missing]];
   const changes=data.sample.map(r=>'<tr><td>'+esc(r.name)+'<small class="sub">'+esc(r.code)+'</small></td><td>'+esc(r.action)+'</td><td>'+esc(r.changes.join(', ')||'—')+'</td><td>'+esc(r.manager||'—')+'</td></tr>');
   $('hr-preview').innerHTML=box('Sync preview',
     '<div class="hr-counts">'+totals.map(([label,num])=>'<div><strong>'+num+'</strong><small>'+label+'</small></div>').join('')+'</div>'+
     (data.errorCount?'<p class="error">Correct '+data.errorCount+' issue(s) and preview again. No changes saved.</p>'+issues(data.problems):'')+
     (data.warnings.length?'<details open><summary>Review notes ('+data.warnings.length+')</summary>'+issues(data.warnings)+'</details>':'')+
     (changes.length?'<div class="hr-list">'+table(['First 100 changes','Action','Fields','Reporting manager'],changes,'')+'</div>':'')+
     '<p class="hint">Reporting managers can review their assigned requests. Missing staff stay unchanged. New staff start with the temporary password and must change it at first sign-in.</p>'+
     (data.errorCount?'':'<div class="hr-line">'+note('Saving applies these changes now.')+btn('confirm','Save & sync','primary')+'</div>'));
   $('hr-preview').scrollIntoView({block:'start'});
 }

 async function execute(action,b){
   if(running)return;
   if(action==='edit'){screen('');connect();return}
   if(action==='branch'||action==='remove'){
     if(action==='branch')$('hr-pairs').insertAdjacentHTML('beforeend',branchRow());
     else b.closest('.hr-pair').remove();
     $('hr-fields').oninput();return;
   }
   if(action.startsWith('run-')){modal('Sync details',issues(state.runs[Number(action.slice(4))].details));return}
   if(action==='test'&&!$('hr-connect').reportValidity())return;
   if(action==='preview'&&!$('hr-fields').reportValidity())return;
   running=true;
   const toggle=disabled=>root.querySelectorAll('button,input,select').forEach(el=>el.disabled=disabled);
   let timer;
   try{
     screen(({test:'Connecting to SQL Server…',columns:'Loading employee source…',preview:'Validating HRMS records…',sync:'Sync in progress…',confirm:'Applying changes…'})[action]||'Loading settings…');
     if(action==='test'){
       const input=values('hr-connect');
       input.trustServerCertificate=$('hr-connect').elements.trustServerCertificate.checked;
       $('hr-connect').elements.password.value='';
       $('hr-map').replaceChildren();$('hr-view').replaceChildren();$('hr-preview').replaceChildren();
       toggle(true);
       const data=await call('test',input);
       if(!root.isConnected)return;
       views=data.views;token=data.token;
       $('hr-view').innerHTML='<p class="hr-ok">Connected as '+esc(data.account)+'</p><div class="hr-line"><label>Employee source<select id="hr-source">'+
        opts(views.map(v=>[v.id,v.schema+'.'+v.name]),saved?.view.id)+'</select></label>'+btn('columns','Load columns')+'</div>';
       $('hr-source').onchange=()=>{$('hr-map').replaceChildren();$('hr-preview').replaceChildren()};
       screen('');$('hr-view').scrollIntoView({block:'nearest'});return;
     }
     if(action==='columns'){
       toggle(true);
       const data=await call('columns',{token,id:$('hr-source').value});
       if(root.isConnected){$('hr-preview').replaceChildren();mapForm(data.columns,data.branches);screen('')}
       return;
     }
     if(action==='preview'){
       const {active,inactive,...mapping}=values('hr-fields');
       const branches=[...root.querySelectorAll('.hr-pair')].map(e=>({name:e.querySelector('input').value,plant:Number(e.querySelector('select').value)}));
       toggle(true);$('hr-preview').replaceChildren();
       const data=await call('preview',{token,mapping,active,inactive,branches});
       if(root.isConnected){review(data);screen('')}
       return;
     }
     toggle(true);
     let result;
     if(action==='confirm'||action==='sync'){
       timer=setInterval(async()=>{
         try{
           const {busy}=await call('status');
           if(root.isConnected&&running&&busy)screen(busy.phase+(busy.total?' · '+busy.done+' of '+busy.total:''));
         }catch{}
       },1800);
       result=await call(action,{token:previewToken});
       if(!root.isConnected)return;
       members=await api('manage/members');
     }
     if(!root.isConnected)return;
     state=action==='schedule'?await call('schedule',{auto:$('hr-auto').checked,minutes:Number($('hr-interval').value)}):await call('status');
     if(!root.isConnected)return;
     saved=state.settings;
     screen(result?.blocked?'Sync blocked. Review the latest run below.':result?'Sync complete.':action==='schedule'?'Schedule saved.':'',!!result?.blocked);
     if(saved)dashboard();else connect();
     if(result)root.scrollIntoView({block:'start'});
   }catch(e){
     if(!root.isConnected)return;
     if(e.status===403){await loginPage('admin',e.message);return}
     screen(e.message,true);
     if(action==='sync'){try{state=await call('status');if(root.isConnected)dashboard()}catch{}}
     if(action==='load')panel.innerHTML=btn('load','Retry');
   }finally{clearInterval(timer);running=false;toggle(false)}
 }
 root.addEventListener('click',e=>{
   const b=e.target.closest('[data-hr]');
   if(b)execute(b.dataset.hr,b);
 });
 await execute('load');
}
