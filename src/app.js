'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleLabel={Employee:'Employee',HOD:'Department HOD',HR:'HR',Gate:'Gate staff',Admin:'Administrator'};
const isWorker = member => member.email.startsWith('worker:');
const roleName = member => (member.hr||JSON.parse(member.register_access||'null')?.hr)?'HR':member.coordinator ? 'Department coordinator' : roleLabel[member.role];
const when=t=>t?new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kolkata'}).format(t):'—';
const local=t=>new Date(t+19800000).toISOString().slice(0,16);
const today=()=>local(Date.now()).slice(0,10);
const passId=p=>'GP-'+String(p.plant).padStart(2,'0')+'-'+String(p.id).padStart(5,'0');
const badge=s=>'<span class="badge '+esc(s.toLowerCase())+'">'+esc(s)+'</span>';
const drawings={
 database:'M3 6C3 1 21 1 21 6S3 11 3 6V18C3 23 21 23 21 18V6M3 12C3 17 21 17 21 12',
 overview:'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
 plant:'M2 21V10l7 4v-4l7 4 1-11h3l2 18H2z M6 17h1m4 0h1m4 0h1',
 staff:'M16 21v-2a6 6 0 0 0-12 0v2 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M17 4q6 3 0 6m1 4q4 1 4 7',
 admin:'M12 2l9 4v6c0 5-6 9-9 10-3-1-9-5-9-10V6z M8 12l3 3 5-6',
 tree:'M9 2h6v6H9z M2 16h6v6H2z M16 16h6v6h-6z M5 16v-4h14v4M12 8v4',
 book:'M5 3h15v18H5q-2 0-2-2V5q0-2 2-2Z M7 3v18m4-13h5m-5 4h4',
 pass:'M3 5h18v14H3z M9 10a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M5 15q2.5-3 5 0m3-5h5m-5 4h3',
 exit:'M10 3H4v18h6 M10 12h12m-5-5 5 5-5 5',
 back:'M14 3h6v18h-6 M14 12H2m5-5-5 5 5 5',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
 key:'M20 4a5 5 0 0 0-8 6L3 19v2h5v-3h3v-3l3-3a5 5 0 0 0 6-8Z M17 7h.1',
 arrow:'M4 12h16m-6-6 6 6-6 6',
 add:'M12 4v16M4 12h16',
 upload:'M3 16v5h18v-5 M12 15V3m-5 5 5-5 5 5',
 download:'M3 16v5h18v-5 M12 3v12m-5-5 5 5 5-5',
 calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
 print:'M6 8V3h12v5 M6 17H2V8h20v9h-4M6 13h12v8H6z'
};
const icon=name=>name?'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+drawings[name]+'"/></svg>':'';
const navIcons={'HRMS integration':'database','Admin overview':'overview',Overview:'overview',Plants:'plant','Gate logins':'key','Users & workers':'staff','Departments & HODs':'tree',Approvals:'admin','Pass register':'book','Deleted passes':'back',Register:'book','Gate desk':'exit','My requests':'pass'};
const actIcons={bulk:'upload',template:'download',new:'add',assign:'add',export:'download',print:'print','back-login':'exit',password:'key','plant-add':'add'};
function button(label,act,cls='secondary',value=''){
 const current=cls.includes('navbtn active')?' aria-current="page"':'';
 const image=cls.includes('navbtn')?navIcons[value]:actIcons[act];
 return '<button type="button" class="'+cls+'" data-act="'+act+'" data-v="'+esc(value)+'"'+current+'>'+icon(image)+esc(label.replace(/^＋ /,''))+'</button>';
}
let session,passes=[],deletedPasses=[],members=[],page='',plant=1,status='',search='',selected=null,loadVersion=0,submitting=false,toastTimer,requestKey;
const plantLabel = p => p.code + ' · ' + p.name;
const plantActive = id => session.plants.some(p=>p.id===Number(id)&&p.enabled);
function plantName(n) {
 const record=session.plants.find(p=>p.id===Number(n));
 return record ? plantLabel(record) : 'Plant '+n;
}
const opts=(pairs,val)=>pairs.map(([k,v])=>'<option value="'+esc(k)+'" '+(String(k)===String(val)?'selected':'')+'>'+esc(v)+'</option>').join('');
const plants=(val,activeOnly=false)=>opts(session.plants.filter(p=>!activeOnly||p.enabled||p.id===val).map(p=>[p.id,plantLabel(p)+(p.enabled?'':' (disabled)')]),val);
function notice(t){$('toast').textContent=t;$('toast').className='show';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').className='',3500)}
function heading(title,intro,action=''){document.title=title+' | Gatepass';$('title').textContent=title;$('intro').textContent=intro;$('primary').innerHTML=action;$('path').textContent=page||'Account'}
function metrics(items){
 const symbols=['exit','clock','back'];
 return '<section id="metrics" aria-label="Summary">'+items.map(([label,n,foot],i)=>
   '<div class="metric"><span class="symbol">'+icon(({'Active staff':'staff',Employees:'staff','Department HODs':'tree','Gate staff':'admin'})[label]||symbols[i])+'</span><span>'+label+'</span><strong>'+n+'</strong><small>'+foot+'</small></div>').join('')+'</section>';
}
function table(headers,rows,empty){return '<div class="scroll"><table><thead><tr>'+headers.map(v=>'<th scope="col">'+v+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.map(row=>{let col=0;return row.replace(/<td(?=[ >])/g,()=>'<td data-title="'+esc(headers[col++])+'"')}).join(''):'<tr><td colspan="'+headers.length+'" class="empty">'+empty+'</td></tr>')+'</tbody></table></div>'}
function plantSelect(){return '<label>Plant<select id="plant-select">'+plants(plant)+'</select></label>'}
function newRequestKey(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 // getRandomValues is available on private HTTP origins as well.
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;
 bytes[8]=(bytes[8]&63)|128;
 return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('');
}
function nav(){
 const m=session.member;
 const pages=session.manager?['Admin overview','Plants',...(session.rootAdmin?['Gate logins']:[]),'Users & workers','Departments & HODs','Approvals','Pass register',...(session.superadmin?['Deleted passes']:[]),...(loginInfo.hrms?['HRMS integration']:[])]:
   m?.sharedGate?['Gate desk','Register']:m?['Overview','Register',...(m.role==='HOD'?['Approvals','My requests']:[...(m.role==='Gate'?['Gate desk']:[]),...(passes.some(p=>p.canDecide)?['Approvals']:[])])]:[];
 if(!pages.includes(page))page=pages[0]||'';
 $('mobile-nav').innerHTML=opts(pages.map(k=>[k,k]),page);
 $('mobile-nav').hidden=!pages.length;
 $('current-name').textContent=m?.name||'Administrator';
 $('navigation').innerHTML=pages.map(k=>button(k,'page','navbtn '+(k===page?'active':''),k)).join('');
 $('org').textContent=session.manager?'Administration':m?plantName(m.plant):'Plant operations';
 $('account').innerHTML='<div class="profile"><span class="avatar">'+esc((m?.name||'Admin').split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase())+'</span><strong>'+esc(m?.name||(session.manager?'Administrator':'Site account'))+'</strong><small>'
   +esc(m?roleName(m)+' · '+m.department:session.manager?'All plants':'Awaiting assignment')+'</small></div><small>'+esc(session.email)+'</small>'
   +(loginInfo.local&&!session.manager&&!m?.sharedGate?button('Change password','password','account-action'):'')
   +button(loginInfo.local?'Sign out':'Back to login','back-login','account-action')
   +(loginInfo.local?'':'<a target="_top" href="/signout-with-chatgpt?return_to=%2F">Sign out</a>');
}
async function refresh(soft=false){
 if(!workspaceMode)return;
 const version=++loadVersion;
 try{
   const s=await api('session');
   if(version!==loadVersion)return;
   const [p,m,d,deleted,rules]=await Promise.all([
     s.manager?api('manage/passes'):s.member?api('passes'):[],
     s.manager?api('manage/members'):[],
     s.manager?api('manage/departments'):[],
     s.superadmin?api('manage/deleted'):[],
     s.manager?api('manage/authorization'):[]
   ]);
   if(version!==loadVersion)return;
   if(soft&&($('dialog').open||submitting))return;
   $('sync-status').textContent='Updated '+local(Date.now()).slice(11)+' IST'+(loginInfo.local?' · '+loginInfo.idleMs/60000+' min idle limit':'');
   const same=soft&&JSON.stringify([session,passes,members,mappings,deletedPasses,approvalRules])===JSON.stringify([s,p,m,d,deleted,rules]);
   if(same&&page!=='Admin overview'&&!status)return;
   session=s;passes=p;members=m;mappings=d;deletedPasses=deleted;approvalRules=rules;
   if(page==='Deleted passes'&&document.activeElement?.id==='deleted-search'){renderDeletedRows();return}
   if(page==='Departments & HODs'&&document.activeElement?.id==='department-search'){renderDepartmentRows();return}
   if(page==='Users & workers'&&document.activeElement?.id==='employee-search'){renderEmployeeResults();return}
   if(['search','date-from','date-to'].includes(document.activeElement?.id)&&$('pass-results')){renderPassResults();return}
   nav();render();
 }catch(e){
   if(soft&&version===loadVersion&&(!e.status||e.status>=500)){
     $('sync-status').textContent='Update failed · Retrying';
     return;
   }
   if(version===loadVersion)await loginPage(workspaceMode==='admin'?'admin':'staff',e.message);
 }
}
function render(){
 if(!session)return;
 if(loginInfo?.local){
   const previous=history.state?.gatepass;
   if(previous?.page!==page||previous?.mode!==workspaceMode||previous?.plant!==plant)
     history.replaceState({gatepass:{mode:workspaceMode,page,plant}},'');
 }
 if(session.manager){
   if(page==='HRMS integration'&&loginInfo.local)return renderHrms();
   if(page==='Deleted passes'&&session.superadmin)return renderDeleted();
   if(page==='Admin overview')return adminDashboard();
   if(page==='Users & workers')return renderAdmin();
   if(page==='Departments & HODs')return renderDepartments();
   if(page==='Gate logins'&&session.rootAdmin)return renderGateLogins();
   if(page==='Plants')return renderPlants();
 }
 if(!session.member&&!session.manager){
   heading('Account awaiting assignment','Your sign-in email has no active staff assignment. Ask your administrator to assign a plant and role.');
   $('workspace').innerHTML='<section class="panel plain-card"><strong>'+esc(session.email)+'</strong><div class="actions">'+button('Back to login','back-login')+button('Check assignment','refresh','primary')+'</div></section>';
   return;
 }
 const m=session.member||{role:'Admin'},isGate=m.role==='Gate',isHead=m.role==='HOD';
 const title=page==='Overview'?(isGate?'Gate overview':isHead?'Department overview':m.coordinator?'My requests':'My gate passes'):page;
 heading(title,session.manager?'All plants · View and export gate movements':plantName(m.plant)+' · '+m.department+' · '+roleName(m),session.superadmin||(m.role==='Employee'||isHead)&&plantActive(m.plant)?button('＋ New pass','new','primary'):'');
 const states=page==='Approvals'?['Pending']:page==='Gate desk'?['Approved','Out']:['Pending','Approved','Out','Returned','Rejected','Cancelled','Expired','Overdue','Returned today'];
 const ownScope=passes.filter(p=>!p.readOnly);
 const summary=page==='Overview'?metrics([['Currently out',ownScope.filter(p=>p.status==='Out').length,'Awaiting return'],['Pending approval',ownScope.filter(p=>p.status==='Pending').length,'Awaiting a decision'],['Returned today',ownScope.filter(p=>p.in_at&&local(p.in_at).slice(0,10)===today()).length,'Back on site']]):'';
 const multi=session.manager||(page==='Register'&&m.readPlants?.length);
 const registerPlants=session.plants.filter(p=>session.manager||p.id===m.plant||m.readPlants?.includes(p.id)||passes.some(v=>v.plant===p.id));
 const paused=session.member&&!plantActive(m.plant)?'<p class="plant-warning">This plant is disabled. Gate staff can still record returns.</p>':'';
 $('workspace').innerHTML=paused+summary+'<section class="panel"><div class="panel-head"><div><h2>'+(page==='Approvals'?(session.manager?'All plant approvals':'Approval queue'):page==='Gate desk'?'Gate movements':'Pass register')+'</h2><p>'+esc(session.manager?'Employee, approval and movement history':m.readPlants?.length&&page==='Register'?'Your passes and read-only plant records':isGate?'Passes at '+plantName(m.plant):isHead?page==='My requests'?'Passes you submitted for yourself or an employee':'Your requests and passes assigned to you':m.coordinator?'Your passes and requests you submitted for workers':'Your requests and movement history')+'</p></div>'+(m.sharedGate?'':button('Export XLSX','export'))+'</div><div class="filters">'+(multi?'<select id="register-plant" aria-label="Filter by plant"><option value="">All plants</option>'+opts(registerPlants.map(p=>[p.id,plantLabel(p)]),adminFilter)+'</select>':'')+'<div class="lookup">'+icon('search')+'<input class="search" id="search" type="search" value="'+esc(search)+'" aria-label="Search passes" placeholder="Search employee or pass ID"></div><select id="status" aria-label="Filter by status">'+opts([['','All statuses'],...states.map(s=>[s,s])],status)+'</select></div>'+
   '<div class="filters period"><label>From date<input type="date" id="date-from" value="'+dateFrom+'"></label>'+
   '<label>To date<input type="date" id="date-to" value="'+dateTo+'"></label>'+button('Clear filters','reset-register','rowlink')+
   '<span id="date-warning" role="alert"></span></div><div id="pass-results"></div></section>';
 renderPassResults();
}
function filteredPasses(){
 return passes.filter(p=>(!dateFrom||p.pass_date>=dateFrom)&&(!dateTo||p.pass_date<=dateTo)&&(!adminFilter||p.plant===adminFilter)&&(!p.readOnly||page==='Register')&&(page!=='My requests'||p.initiated)&&(page!=='Approvals'||(p.status==='Pending'&&(p.canDecide||session.manager)))&&(page!=='Gate desk'||['Approved','Out'].includes(p.status))&&(!status||p.status===status||(status==='Overdue'&&p.status==='Out'&&p.due<Date.now())||(status==='Returned today'&&p.in_at&&local(p.in_at).startsWith(today())))&&(!search||[passId(p),p.name,p.employee_code,p.department,plantName(p.plant),p.history[0]?.actor].join(' ').toLowerCase().includes(search.toLowerCase())));
}
function renderDeleted(){
 heading('Deleted passes','Review the deletion reason and restore a pass to its previous status.');
 $('workspace').innerHTML='<section class="panel"><div class="filters"><div class="lookup">'+icon('search')+'<input type="search" id="deleted-search" class="search" aria-label="Search deleted passes" placeholder="Name, employee code or pass ID" value="'+esc(search)+'"></div></div><div id="deleted-results"></div></section>';
 renderDeletedRows();
}
function renderDeletedRows(){
 const rows=deletedPasses.filter(p=>searchable([p.name,p.employee_code,passId(p),plantName(p.plant)].join(' ')).includes(searchable(search))).map(p=>
   '<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">'+esc(p.employee_code)+' · '+esc(plantName(p.plant))+'</small></td><td>'+esc(passId(p))+'<small class="sub">'+esc(p.pass_date)+'</small></td><td>'+esc(p.previous||'Unknown')+'</td><td>'+esc(p.actor)+'<small class="sub">'+when(p.updated)+'</small></td><td class="wrap">'+esc(p.note||'—')+'</td><td>'+button('Restore','restore','rowlink',p.id)+'</td></tr>');
 $('deleted-results').innerHTML=table(['Employee','Pass','Previous status','Deleted by','Reason','Action'],rows,'No deleted passes match this view.');
}
function renderPassResults(){
 const isHead=session.member?.role==='HOD';
 const filtered=filteredPasses();
 $('date-warning').textContent=dateFrom&&dateTo&&dateFrom>dateTo?'From date must be on or before To date.':'';
 const exportButton=document.querySelector('[data-act="export"]');
 if(exportButton)exportButton.disabled=!filtered.length;
 const rows=filtered.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">'+esc(p.employee_code)+' · '+esc(p.department)+(session.manager||isHead||p.readOnly?' · '+esc(plantName(p.plant)):'')+'</small>'+(p.delegated?'<small class="sub">Submitted by '+esc(p.history[0].actor)+'</small>':'')+'</td><td class="id">'+passId(p)+'<small class="sub">'+esc(p.pass_date)+'</small></td><td>'+badge(p.status)+(p.readOnly?'<small class="sub">Read only</small>':'')+progressText(p)+'</td><td>'+when(p.due)+(p.status==='Out'&&p.due<Date.now()?'<small class="sub overdue">Overdue</small>':'')+'</td><td>'+button('View','detail','rowlink',p.id)+'</td></tr>');
 $('pass-results').innerHTML=table(['Employee','Pass ID / date','Status','Expected return','Details'],rows,'No passes match this view.')+'<div class="foot"><span>'+filtered.length+(filtered.length===1?' pass':' passes')+'</span><span>Plant time (IST)</span></div>';
}
let employeeSearch='',employeeLimit=100;
const searchable=value=>String(value??'').normalize('NFKC').trim().toUpperCase();
const compactCode=value=>searchable(value).replace(/[\s_-]+/g,'');
const canReset=m=>loginInfo.local&&loginInfo.starter&&m.enabled&&m.hr_active!==0&&!isWorker(m);
function renderEmployeeResults(){
 const query=searchable(employeeSearch);
 const code=compactCode(query);
 const words=query.split(/\s+/);
 const matches=members.filter(m=>{
   if(!query)return m.plant===plant;
   const id=compactCode(m.employee_code);
   if(code&&id.includes(code))return true;
   const name=searchable(m.name);
   return words.every(word=>name.includes(word)||searchable(m.employee_code).includes(word));
 });
 if(code)matches.sort((a,b)=>Number(compactCode(b.employee_code)===code)-Number(compactCode(a.employee_code)===code));
 const visible=query?matches.slice(0,employeeLimit):matches;
 const rows=visible.map(m=>'<tr><td><strong>'+esc(m.name)+'</strong><small class="sub">'+esc(m.employee_code)+(m.hr_active!=null?' · HRMS'+(m.hr_active?'':' inactive'):'')+'</small></td>'+(query?'<td>'+esc(plantName(m.plant))+'</td>':'')+'<td>'+esc(m.department)+'</td><td><span class="role-tag '+m.role.toLowerCase()+'">'+roleName(m)+'</span>'+(m.super_grant?'<small class="sub">Superadmin</small>':'')+(m.reports?'<small class="sub">Reporting manager</small>':'')+(m.hr_manager?'<small class="sub">Reports to '+esc(m.hr_manager.split('@')[0])+'</small>':'')+(m.shop_floor?'<small class="sub">Shop floor</small>':'')+(m.enabled?'':'<small class="sub">Disabled</small>')+'</td><td class="wrap">'+(isWorker(m)?'No login':esc(m.email)+(loginInfo.local&&!m.has_password?'<small class="sub warn">'+(loginInfo.starter&&!m.reset_pending?'Default password':'Activation required')+'</small>':''))+'</td><td>'+button('Manage','edit','rowlink',m.email)+(canReset(m)?button('Reset password','reset-password','rowlink',m.email):'')+(session.superadmin&&m.enabled&&plantActive(m.plant)&&m.hr_active!==0?button('New pass','new-for','rowlink',m.email):'')+'</td></tr>');
 $('assignment-heading').textContent=query?'Employee search':'Plant assignments';
 $('assignment-context').textContent=query?'Searching all plants. Clear the search to return to '+plantName(plant)+'.':plantName(plant);
 $('employee-results').innerHTML=table(['User',...(query?['Plant']:[]),'Department','Role','Sign-in email','Access'],rows,
   query?'No name or employee code matches “'+esc(employeeSearch.trim())+'” in any plant.':'<strong>No users assigned to this plant yet.</strong>Add an employee, their department HOD and a gate user to try the workflow.');
 const more=matches.length>visible.length;
 if(more)$('employee-results').insertAdjacentHTML('beforeend',button('Show more','more-users','secondary'));
 $('employee-count').textContent=query?(more?'Showing '+visible.length+' of ':'')+matches.length+(matches.length===1?' match':' matches')+' across all plants':matches.filter(m=>m.enabled).length+' active users';
}
function renderAdmin(){
 const users=members.filter(m=>m.plant===plant);const active=users.filter(m=>m.enabled);
 heading('Users & workers','Search by name or employee code across all plants. Counts below are for the selected plant.',
   plantActive(plant)?button('Add worker','add-worker')+button('＋ Assign user','assign','primary'):'');
 $('workspace').innerHTML=metrics([['Employees',active.filter(u=>u.role==='Employee').length,'Including shop-floor workers'],['Department HODs',active.filter(u=>u.role==='HOD').length,'Approve requests'],['Gate staff',active.filter(u=>u.role==='Gate').length,'Record exits and returns']])+'<section class="panel"><div class="panel-head"><div><h2 id="assignment-heading">Plant assignments</h2><p id="assignment-context">'+esc(plantName(plant))+'</p></div>'+button('Rename plant','rename')+'</div><div class="filters">'+plantSelect()+'<div class="lookup">'+icon('search')+'<input class="search" id="employee-search" type="search" autocomplete="off" spellcheck="false" value="'+esc(employeeSearch)+'" aria-label="Search by name or employee code across all plants" placeholder="Name or employee code"></div>'+(plantActive(plant)?button('Bulk upload','bulk'):'<span class="warn">Enable this plant to add users.</span>')+'</div><div id="employee-results"></div><div class="foot" id="employee-count" role="status"></div></section><p class="setup-note">'+(loginInfo.local?loginInfo.starter?'Staff can keep the default password or change it after signing in. Select Reset password to restore the default.':'Use Manage to issue an individual activation code.':'Use Assign user for individual logins and grant Site access separately.')+' Use Add worker for employees without logins. Keep coordinators and workers in the same department. Assign their approver under Departments &amp; HODs.</p>';
 renderEmployeeResults();
}
function modal(title,body){const d=$('dialog');d.innerHTML='<div class="dialogtop"><h2 id="dialog-title">'+esc(title)+'</h2><button type="button" aria-label="Close dialog" class="close" data-act="close">×</button></div><div class="dialogbody">'+body+'<p class="error" id="error" role="alert"></p></div>';if(!d.open)d.showModal();d.scrollTop=0}
const input=(label,name,value='',type='text',extra='')=>'<label>'+label+'<input type="'+type+'" name="'+name+'" value="'+esc(value)+'" '+extra+' required></label>';
function form(id,fields,label,extras=''){return '<form id="'+id+'"><div class="formgrid">'+fields+'</div><div class="actions">'+extras+button('Close','close')+'<button class="primary" type="submit">'+label+'</button></div></form>'}
function staffPasswordFields(user){
 if(!user.enabled)return '<p class="hint">Save this assignment before issuing a login code.</p>';
 return '<fieldset class="credentials"><legend>Individual activation</legend><p class="small-note">Verify the employee’s identity first. Issuing a code resets their login and ends existing sessions.</p>'
   +(canReset(user)?button('Reset password','reset-password','secondary',user.email):'')
   +button('Issue activation code','issue-code','secondary',user.email)+'</fieldset>';
}
function assign(email='',workerOnly=false){
 const u=members.find(x=>x.email===email)||{};selected=email;
 const worker = workerOnly || Boolean(email && isWorker(u));
 const identity = worker
   ? '<p class="hint">A department coordinator can request passes for this worker. No sign-in email is required.</p>'
   : input('Sign-in email','email',u.email,'email','readonly placeholder="Employee ID + @chandansteel.net"');
 const departments = [...new Set([...members.map(m=>m.department),...mappings.map(d=>d.name)])];
 const fields = input('Full name','name',u.name,'text','maxlength="120"')
   + '<div class="two">'+input('Employee ID','code',u.employee_code,'text',email&&!worker?'readonly':'maxlength="40"')
   + '<label>Plant<select name="plant" aria-label="Plant">'+plants(u.plant||plant,true)+'</select></label></div>'+identity
   + input('Department','department',u.department,'text','list="depts" maxlength="80"')
   + '<datalist id="depts">'+departments.map(d=>'<option value="'+esc(d)+'">').join('')+'</datalist>';
 const profile='<details class="employee-profile"'+(u.designation||u.joining_date||u.enroll_no||u.grade?' open':'')+'><summary>Employment details</summary>'
   +'<div class="two"><label>Designation<input name="designation" maxlength="120" value="'+esc(u.designation)+'"></label>'
   +'<label>Joining date<input type="date" min="1900-01-01" name="joining_date" value="'+esc(u.joining_date)+'"></label>'
   +'<label>Enroll No<input name="enroll_no" maxlength="40" value="'+esc(u.enroll_no)+'"></label>'
   +'<label>Grade<input name="grade" maxlength="80" value="'+esc(u.grade)+'"></label></div></details>';
 const access=JSON.parse(u.register_access||'null');
 const role = access?.hr?'HR':u.role||'Employee';
 const showRegister=['HR','HOD'].includes(role)||!!u.reports;
 const grants=worker?'':'<fieldset id="register-grants" '+(showRegister?'':'hidden disabled')+' data-reports="'+Number(!!u.reports)+'"><legend>Read-only plant access</legend>'+
   '<p class="small-note">View and export these plants in Register. Approval and gate permissions stay unchanged.</p><div class="grant-list">'+
   session.plants.filter(p=>p.enabled).map(p=>'<label class="checkline"><input type="checkbox" name="readPlant" value="'+p.id+'" '+(access?.plants?.includes(p.id)?'checked':'')+'>'+esc(plantLabel(p))+'</label>').join('')+'</div></fieldset>';
 const permissions = worker ? '' :
   '<label>Role<select name="role" aria-label="Role">'+opts(Object.entries(roleLabel).filter(([key])=>key!=='Admin'),role)+'</select></label>'
   + (session.rootAdmin&&email&&u.enabled&&u.hr_active!==0?'<fieldset><legend>Additional role · Superadmin</legend><p class="small-note">All plants, approvals, gate movements and account management. Staff access stays separate.</p>'+button(u.super_grant?'Revoke Superadmin':'Grant Superadmin','super-role','secondary',email)+'</fieldset>':'')
   + '<div id="coordinator-permission" '+(role!=='Employee'?'hidden':'')+'>'
   + '<label class="checkline"><input name="coordinator" type="checkbox" '+(u.coordinator?'checked':'')+'>Department coordinator</label>'
   + '<p class="small-note">Can request passes for shop-floor workers in this plant and department.</p>'
   + '<label class="checkline"><input name="shopFloor" type="checkbox" '+(u.shop_floor?'checked':'')+'>Shop-floor worker</label>'
   + '<p class="small-note">Allows your department coordinator to submit a pass for this employee.</p></div>';
 const title=worker?(email?'Manage worker':'Add worker'):(email?'Manage user':'Assign user');
 const saveLabel=email&&!u.enabled?'Reactivate assignment':worker?'Save worker':'Save assignment';
 modal(title,form(worker?'worker':'assignment',fields+permissions+grants+profile+(loginInfo.local&&!worker?staffPasswordFields(u):'')+routeEditor(JSON.parse(u.approvers||'[]'),true)
   +(u.hr_manager?'<p class="small-note">Reporting HOD · '+esc(u.hr_manager.split('@')[0])+'</p>':u.enabled?'<p class="small-note">No reporting HOD. The department rule applies before the plant fallback'+(ruleNames('fallback:'+u.plant)?' · '+esc(ruleNames('fallback:'+u.plant)):'')+'.</p>':'')
   +authorizationEditor('employee:'+email,ruleNames('department:'+u.plant+':'+u.department)||ruleNames('plant:'+(u.plant||plant))||'Department or plant default'),saveLabel,
   email&&u.enabled?button(worker?'Disable worker':'Disable access','disable','minimal'):''));
 $('approval-route').hidden=role==='Gate';
 $('approval-route').disabled=role==='Gate';
 numberStages();
}
function superNewPass(email){
 requestKey=newRequestKey();
 const available=members.filter(m=>m.enabled&&m.hr_active!==0&&plantActive(m.plant));
 const label=m=>m.employee_code+' · '+m.name+' · '+plantLabel(session.plants.find(p=>p.id===m.plant));
 const chosen=available.find(m=>m.email===email);
 modal('New employee gate pass',form('super-request',
   input('Employee name or code','employee',chosen?label(chosen):'','text','list="pass-employees" autocomplete="off"')+
   '<datalist id="pass-employees">'+available.map(m=>'<option value="'+esc(label(m))+'"></option>').join('')+'</datalist>'+
   input('Pass date','date',today(),'date','min="'+today()+'"')+
   input('Expected return (IST)','due',local(Date.now()+3600000),'datetime-local')+
   '<label>Reason for exit<textarea name="reason" maxlength="500" required></textarea></label>','Submit request'));
 $('super-request').onsubmit=e=>{
   e.preventDefault();e.stopPropagation();
   const data=Object.fromEntries(new FormData(e.target));
   const found=available.filter(m=>label(m)===data.employee||searchable(m.employee_code)===searchable(data.employee));
   if(found.length!==1){$('error').textContent='Choose one employee from the list.';return}
   const {plant,employee_code:code}=found[0];
   save('manage/super-pass',{action:'create',plant,code,key:requestKey,reason:data.reason,date:data.date,due:Date.parse(data.due+':00+05:30')},r=>detail(r.id));
 };
}
async function newPass(){
 if(session.superadmin)return superNewPass();
 requestKey=newRequestKey();
 const m=session.member;
 const context='<p class="hint">'+esc(plantName(m.plant))+' · '+esc(m.department)+'</p>';
 const head=m.role==='HOD';
 const recipient=m.coordinator||head
   ? '<label>Pass for<select id="recipient" aria-label="Pass for"><option value="self">Myself · '+esc(m.name)+'</option><option value="worker">'+(head?'Employee I supervise':'Shop-floor worker')+'</option></select></label>'
     + '<div id="worker-fields" hidden><label>Employee<select id="worker-code" name="workerCode" aria-label="Employee" disabled required></select></label><p id="worker-hint" class="small-note"></p></div>'
   : '<strong>'+esc(m.name)+' · '+esc(m.employee_code)+'</strong>';
 modal('New gate pass',form('request',(head?'<p class="hint">A different eligible HOD must approve your request.</p>':context)+recipient
   + input('Pass date','date',today(),'date','min="'+today()+'"')
   + input('Expected return (IST)','due',local(Date.now()+3600000),'datetime-local')
   + '<label>Reason for exit<textarea name="reason" rows="3" maxlength="500" required></textarea></label>','Submit request'));
 if(!m.coordinator&&!head)return;
 const picker=$('worker-code');
 picker.innerHTML='<option value="">Loading employees…</option>';
 try{
   const workers=await api('workers');
   if(!picker.isConnected)return;
   picker.innerHTML=opts([['','Select an employee'],...workers.map(w=>[head?w.plant+':'+w.employee_code:w.employee_code,w.name+' · '+w.employee_code+(head?' · '+w.department+' · '+plantName(w.plant):'')])],'');
   $('worker-hint').textContent=workers.length?'Submitted by '+m.name+' for the selected employee.':head?'No active employees are assigned to you.':'No eligible shop-floor workers in this department. Ask the access manager to add a worker.';
 }catch(e){
   picker.innerHTML='<option value="">Unable to load employees</option>';
   if(picker.isConnected)$('worker-hint').textContent=e.message;
 }
}
function progressText(p){
 if(p.paused)return '<small class="sub warn">Plant disabled</small>';
 if(p.stage==='authorization'){
   const current=p.steps?.find(s=>!s.done);
   return '<small class="sub">Pending Authorization Approval · '+esc(current?.name||'Review assignment')+'</small>';
 }
 if(!p.steps)return p.stage==='hod'?'<small class="sub">Pending HOD Approval</small>':'';
 const index=p.steps.findIndex(s=>!s.done);
 if(index<0)return '<small class="sub">Pending HOD Approval · Assign a HOD</small>';
 return '<small class="sub">Pending HOD Approval · '+(p.anyHod?'Any one HOD':'HOD '+(index+1)+' of '+p.steps.length)+' · '+esc(p.steps[index].name)+'</small>';
}
function detail(id){
 const p=passes.find(x=>x.id===Number(id));
 if(!p){$('dialog').close();notice('Pass updated. It is no longer in your queue.');return}selected=p.id;
 const role=session.member?.role||'Admin',field=(k,v)=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>';
 let actions='';
 if(!p.authorizationOnly&&(role==='Employee'||(role==='HOD'&&p.initiated))&&['Pending','Approved'].includes(p.status))actions=button('Cancel pass','cancel');
 if(p.canDecide&&p.status==='Pending')actions=button('Reject','rejection')+button(p.stage==='authorization'?'Authorize pass':'Approve pass','approve','primary');
 if(session.correct&&['Out','Returned'].includes(p.status))actions=button('Correct movement time','correct-time','secondary');
 if(role==='Gate'&&!p.paused&&p.status==='Approved'&&p.pass_date===today())actions=button('Record exit','exit','primary');
 if(role==='Gate'&&p.status==='Out')actions=button('Record return','return','primary');
 if(session.superadmin){
   if(session.rootAdmin&&!p.paused&&p.stage==='authorization'&&p.status==='Pending'&&p.pass_date>=today())actions+=button('Authorize pass','super-authorize','primary');
   if(!p.paused&&p.stage!=='authorization'&&p.status==='Pending'&&p.pass_date>=today())actions+=button('Approve for all HODs','super-approve','primary');
   if(!p.paused&&p.status==='Approved'&&p.pass_date===today())actions+=button('Gate OUT','super-exit','primary');
   if(p.status==='Out')actions+=button('Gate IN','super-return','primary');
   actions+=button('Delete pass','super-delete','secondary');
 }
 if(p.readOnly)actions='<span class="small-note">Read-only access</span>';
 actions+=button('Print gate pass','print','secondary');
 modal(passId(p),'<div class="detailtop"><strong>'+esc(p.name)+'</strong>'+badge(p.status)+'</div>'+progressText(p)+'<dl class="details">'+field('Employee ID',p.employee_code)+field('Submitted by',p.history[0].actor+(p.delegated&&p.history[0].role!=='Superadmin'?(p.history[0].role==='HOD'?' (HOD)':' (coordinator)'):''))+field('Plant',plantName(p.plant))+field('Department',p.department)+field('Pass date',p.pass_date)+field('Expected return',when(p.due))+(p.reason?field('Reason for exit',p.reason):'')+field('Actual exit',when(p.out_at))+field('Actual return',when(p.in_at))+(p.in_at?field('Time outside',Math.floor((p.in_at-p.out_at)/60000)+' min'):'')+'</dl><h3>Pass timeline</h3><ol class="timeline">'+p.history.map(e=>'<li>'+esc(e.label)+(e.note?' · '+esc(e.note):'')+'<small>'+esc(e.actor)+' · '+esc(e.onBehalf&&e.role==='Employee'?'Department coordinator':roleLabel[e.role]||e.role)+' · '+when(e.time)+'</small></li>').join('')+'</ol><div class="actions">'+actions+'</div>');
}
async function exportRegister(){
 const version=authVersion;
 try{
   const {rows}=await api('export',{page,from:dateFrom,to:dateTo,plant:adminFilter,status,search});
   if(version!==authVersion||!session||lockIfIdle())return;
   if(!rows.length)return notice('No matching records are currently accessible.');
   downloadWorkbook(null,[['Pass','Pass date','Plant','Employee','Employee code','Submitted by','Request type','Department','Status','Expected return (IST)','Exit (IST)','Return (IST)'],...rows]);
 }catch(e){if(session)notice(e.message)}
}
async function save(path,body,after,showFirst=false){if(submitting)return;submitting=true;const d=$('dialog');const buttons=[...d.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
 try{const result=await api(path,body);if(showFirst)after(result);await refresh();if(!session)return;if(!showFirst)after(result)}
 catch(e){if(session?.manager&&e.status===403)await loginPage('admin',e.message);else if($('error')){$('error').textContent=e.message;$('error').scrollIntoView({block:'nearest'})}else notice(e.message)}
 finally{submitting=false;buttons.forEach(b=>b.disabled=false)}}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,v=b.dataset.v;
 if(a==='login-tab'){
   if(!loginInfo)loginPage(v);else showLogin(v);
 }
 if(a==='staff-enter')enterWorkspace('staff');
 if(a==='back-login')loginPage();
 if(a==='password'&&workspaceMode==='staff'&&loginInfo.local){
   modal('Change password',form('change-password',
     input('Current password','password','','password','autocomplete="current-password" maxlength="128"')+
     input('New password','newPassword','','password','autocomplete="new-password" minlength="6" maxlength="128"')+
     input('Confirm new password','confirm','','password','autocomplete="new-password" minlength="6" maxlength="128"')+
     '<p class="hint">Use 6 to 128 characters. Numbers alone are fine. Your other sessions will be signed out.</p>','Save password'));
 }
 if(a==='admin-enter')enterWorkspace('admin');
 if(a==='department')editDepartment(v,Number(b.closest('[data-plant]')?.dataset.plant)||plant);
 if(a==='dash-filter'||a==='dash-plant'){
   resetRegister();page='Pass register';
   if(a==='dash-filter')status=v;else adminFilter=Number(v);
   nav();render();window.scrollTo(0,0);
 }
 if(a==='plant-add')modal('Add plant',form('plant-create',input('Plant name','name','','text','maxlength="70"')+'<p class="small-note">The next CH code will be assigned automatically.</p>','Save plant'));
 if(a==='plant-toggle')togglePlant(v);
 if((a==='gate-account'||a==='gate-disable')&&session.rootAdmin){
   const site=session.plants.find(p=>p.id===Number(v));
   if(!site?.enabled)return;
   const disable=a==='gate-disable',action=disable?'disable':site.gateEnabled?'reset':'issue';
   const label=disable?'Disable gate login':site.gateEnabled?'Reset gate password':'Generate password';
   modal('Gate login · '+site.code,form('gate-account',
     '<p><strong>admin_'+esc(site.code.toLowerCase())+'</strong> · '+esc(site.name)+'</p>'+
     '<p>Use the staff sign-in page. This account can view passes and record exits and returns at this plant only.</p>'+
     (site.gateEnabled?'<p>Continuing signs out all devices using this gate login.</p>':'')+
     (disable?'<p>History is retained. Generate a new password to enable this login again.</p>':'<p>The new password will be shown once.</p>')+
     '<input type="hidden" name="plant" value="'+site.id+'"><input type="hidden" name="action" value="'+action+'">',
     label,site.gateEnabled&&!disable?button('Disable login','gate-disable','secondary',site.id):''));
 }
 if(a==='plant-approvals'){
   modal('Plant approvals',form('plant-rules','<p>'+esc(plantName(v))+'</p><input type="hidden" name="plant" value="'+Number(v)+'">'+authorizationEditor('fallback:'+v,'',true)+authorizationEditor('plant:'+v),'Save approvals'));
 }
 if(a==='add-auth'){
   const editor=b.closest('.auth-editor'),mode=editor.querySelector('select');
   if(['inherit','off'].includes(mode.value))mode.value='ordered';
   editor.querySelector('.auth-rows').insertAdjacentHTML('beforeend',approverRow());
   editor.querySelector('.auth-rows').lastElementChild.querySelector('input').focus();
 }
 if(a==='remove-auth')b.closest('.route-row').remove();
 if(a==='add-stage'){
   $('route-rows').insertAdjacentHTML('beforeend',routeRow());
   numberStages();
   $('route-rows').lastElementChild.querySelector('.hod-search').focus();
 }
 if(a==='remove-stage'){b.closest('.route-row').remove();numberStages()}
 if(a==='more-users'){employeeLimit+=100;renderEmployeeResults()}
 if(a==='reset-password'){
   const m=members.find(user=>user.email===v);
   if(!m||!canReset(m))return;
   modal('Reset password?',form('reset-password',
     '<p><strong>'+esc(m.name)+'</strong><br>'+esc(m.employee_code)+' · '+esc(plantName(m.plant))+'<br>'+esc(m.department)+'</p>'+
     '<p>This will restore the default password and sign this employee out of all sessions.</p>'+
     '<input type="hidden" name="email" value="'+esc(m.email)+'"><input type="hidden" name="code" value="'+esc(m.employee_code)+'">','Reset password'));
 }
 if(a==='issue-code'){
   modal('Reset staff access',form('issue-activation','<p>Issue a one-time code for '+esc(v)+'? The current password will stop working immediately.</p>'+input('Verified employee email','email',v,'email','readonly'),'Issue code'));
 }
 if(a==='correct-time'){
   const p=passes.find(item=>item.id===selected);
   const times=[['out_at','Exit'],...(p.in_at?[['in_at','Return']]:[])];
   modal('Correct movement time',form('movement-correction','<p>Only correct a documented time. The original stays in the audit history.</p><label>Movement<select name="field">'+opts(times,'out_at')+'</select></label>'
     +input('Correct time (IST)','time','','datetime-local','max="'+local(Date.now())+'"')
     +input('Source and reason','reason','','text','maxlength="250"'),'Record correction'));
 }
 if(a==='new-for'&&session.superadmin)superNewPass(v);
 if(a==='super-role'&&session.rootAdmin){
   const m=members.find(user=>user.email===v);
   const action=m.super_grant?'revoke':'grant';
   modal(action==='grant'?'Grant Superadmin?':'Revoke Superadmin?',form('grant-role',
     '<p><strong>'+esc(m.name)+' · '+esc(m.employee_code)+'</strong><br>'+esc(plantName(m.plant))+'</p><p>'+(action==='grant'?'This gives full operational access to all plants. Only cslsuperadmin can manage Superadmin grants.':'This ends their administrator sessions. Staff access stays unchanged.')+'</p>'+
     '<input type="hidden" name="action" value="'+action+'"><input type="hidden" name="email" value="'+esc(m.email)+'"><input type="hidden" name="code" value="'+esc(m.employee_code)+'">',action==='grant'?'Grant Superadmin':'Revoke Superadmin'));
 }
 if(a==='restore'&&session.superadmin){
   const p=deletedPasses.find(x=>x.id===Number(v));
   if(!p)return;
   selected=p.id;
   const previous=p.previous==='Approved'&&p.pass_date<today()?'Expired':p.previous;
   modal('Restore pass?',form('super-action','<p>'+esc(passId(p))+' · '+esc(p.name)+' · '+esc(p.employee_code)+'</p><p>Restore as <strong>'+esc(previous)+'</strong> in '+esc(plantName(p.plant))+'?</p>'+
     input('Reason for restoration','reason','','text','maxlength="250"')+'<input type="hidden" name="action" value="restore"><input type="hidden" name="status" value="Deleted">','Restore pass'));
 }
 if(['super-approve','super-authorize','super-delete','super-exit','super-return'].includes(a)&&session.superadmin){
   const action=a.slice(6),p=passes.find(x=>x.id===selected);
   const label={authorize:'Authorize pass',approve:'Approve for all HODs',exit:'Gate OUT',return:'Gate IN',delete:'Delete pass'}[action];
   if(!label||!p)return;
   const message=action==='delete'?'This hides the pass from registers and exports. Its history stays in the database.'+(p.status==='Out'?' This employee is still marked out. Deleting the pass will remove the open exit.':''):
     action==='authorize'?'This completes all remaining authorization steps under cslsuperadmin.':
     action==='approve'?p.requiresAuthorization?'This completes the HOD stage only. Authorization is still required.':'This completes the HOD stage under your Superadmin account.':'This records the current time.';
   modal(label,form('super-action','<p><strong>'+esc(passId(p))+' · '+esc(p.name)+'</strong><br>'+esc(p.employee_code)+' · '+esc(plantName(p.plant))+'</p><p>'+message+'</p>'+
     (['approve','authorize','delete'].includes(action)?input('Reason','reason','','text','maxlength="250"'):'')+
     '<input type="hidden" name="action" value="'+action+'"><input type="hidden" name="status" value="'+esc(p.status)+'">',label));
 }
 if(a==='print')printPass(selected);
 if(a==='plant-users'||a==='plant-name'){
   plant=Number(v);
   if(a==='plant-users'){resetRegister();employeeSearch='';page='Users & workers';nav();render()}
   else modal('Rename plant',form('plant',input('Plant name','name',session.plants.find(p=>p.id===plant).name,'text','maxlength="70"'),'Save plant name'));
 }
 if(a==='page'){employeeSearch='';page=v;resetRegister();departmentSearch='';nav();render();$('title').focus();window.scrollTo(0,0)}
 if(a==='refresh')refresh();if(a==='close')$('dialog').close();
 if(a==='bulk')openBulk();
 if(a==='add-worker')assign('',true);
 if(a==='assign'||a==='edit')assign(v);if(a==='new')newPass();if(a==='detail')detail(v);if(a==='export')exportRegister();
 if(a==='reset-register'){resetRegister();render()}
 if(a==='rename')modal('Rename plant',form('plant',input('Plant name','name',session.plants.find(p=>p.id===plant).name,'text','maxlength="70"'),'Save plant name'));
 if(a==='disable'){
   const user=members.find(m=>m.email===selected);
   const message=isWorker(user)?' will be removed from the active worker list.':' will lose access to this app.';
   modal('Disable assignment','<p>'+esc(user.name)+message+' Their pass history will remain available.</p><div class="actions">'+button('Close','close')+button('Disable','confirm-disable','primary')+'</div>');
 }
 if(a==='confirm-disable')save('manage/disable',{email:selected},()=>$('dialog').close());
 if(a==='rejection')modal('Reject pass',form('reject','<label>Reason for rejection<textarea name="reason" maxlength="250" required></textarea></label>','Reject pass'));
 if(['approve','exit','return','cancel'].includes(a))save('action',{id:selected,action:a,stage:passes.find(p=>p.id===selected)?.stage},r=>detail(r.id));
});
document.addEventListener('change',e=>{
 if(e.target.matches('.auth-mode')){
   const rows=e.target.closest('.auth-editor').querySelector('.auth-rows');
   if(['off','inherit'].includes(e.target.value))rows.replaceChildren();
   else if(!rows.children.length)rows.innerHTML=approverRow();
 }
 if(e.target.id==='approval-mode')numberStages();
 if(e.target.id==='mobile-nav')document.querySelector('#navigation [data-v="'+CSS.escape(e.target.value)+'"]').click();
 if(e.target.id==='register-plant'){adminFilter=Number(e.target.value);render()}
 if(e.target.name==='role'){
   const show=e.target.value==='Employee';
   $('coordinator-permission').hidden=!show;
   const grants=$('register-grants');
   grants.hidden=grants.disabled=!(['HR','HOD'].includes(e.target.value)||show&&grants.dataset.reports==='1');
   $('approval-route').hidden=e.target.value==='Gate';
   $('approval-route').disabled=e.target.value==='Gate';
   if(!show)$('assignment').elements.coordinator.checked=false;
 }
 if(e.target.id==='recipient'){
   const forWorker=e.target.value==='worker';
   $('worker-fields').hidden=!forWorker;
   $('worker-code').disabled=!forWorker;
 }
 if(e.target.id==='plant-select'){departmentSearch='';employeeSearch='';plant=Number(e.target.value);render()}if(e.target.id==='status'){status=e.target.value;render()}});
document.addEventListener('input',e=>{
 if(e.target.matches('.auth-lookup')){
   const q=searchable(e.target.value);
   const people=approverChoices(e.target.closest('.auth-editor').dataset.kind);
   e.target.list.innerHTML=people.filter(m=>searchable(hodTitle(m)).includes(q)).slice(0,40).map(m=>'<option value="'+esc(hodTitle(m))+'">'+esc(hodLocation(m))+'</option>').join('');
 }
 if(e.target.name==='code'&&e.target.form?.id==='assignment'&&!e.target.readOnly){
   const code=e.target.value.trim().toLowerCase();
   e.target.form.elements.email.value=code?code+'@chandansteel.net':'';
 }
 if(e.target.id==='date-from'||e.target.id==='date-to'){dateFrom=$('date-from').value;dateTo=$('date-to').value;renderPassResults()}
 if(e.target.id==='department-search'){departmentSearch=e.target.value;renderDepartmentRows()}
 if(e.target.id==='deleted-search'){search=e.target.value;renderDeletedRows()}
 if(e.target.id==='employee-search'){employeeSearch=e.target.value;employeeLimit=100;renderEmployeeResults()}
 if(e.target.id==='search'){search=e.target.value;renderPassResults()}});
document.addEventListener('submit',e=>{e.preventDefault();const formData=new FormData(e.target);
 const data=Object.fromEntries(formData);
 if(['assignment','worker','department-form'].includes(e.target.id))data.approvers=formData.getAll('approver');
 try{readApprovalEditors(e.target,data)}catch(error){$('error').textContent=error.message;return}
 switch(e.target.id){
 case 'gate-account':
   save('manage/gate-account',{...data,plant:Number(data.plant)},({code,password})=>{
     if(!password){$('dialog').close();notice(code+' disabled');return}
     modal('Gate login ready','<p>Staff sign-in · <strong>'+esc(code)+'</strong></p><p>Copy this password now and share it privately with the gate team. It is shown only once.</p><code id="gate-secret">'+esc(password)+'</code><div class="actions">'+button('Done','close','primary')+'</div>');
     $('dialog').addEventListener('close',()=>{$('gate-secret')?.remove()},{once:true});
   },true);break;
 case 'plant-rules':save('manage/authorization',data,()=>{$('dialog').close();notice('Plant approvals saved')});break;
 case 'plant-create':save('manage/plant',{...data,create:true},r=>{plant=r.plant;$('dialog').close();notice('Plant added')});break;
 case 'plant-toggle':save('manage/plant-status',{plant:data.plant,enabled:data.enabled==='true'},()=>{$('dialog').close();notice('Plant status updated')});break;
 case 'superadmin-login':case 'staff-login':signInAccount(e.target);break;
 case 'change-password':
   if(data.confirm!==data.newPassword){$('error').textContent='Passwords must match.';break}
   save('local/password',{password:data.password,newPassword:data.newPassword},()=>{
     e.target.reset();$('dialog').close();notice('Password changed');
   });break;
 case 'reset-password':
   save('manage/reset-password',data,()=>{$('dialog').close();notice('Default password restored for '+data.code)});break;
 case 'issue-activation':
   save('manage/activation',data,({code,expires})=>{
     modal('Individual activation code','<p>Give this code privately to '+esc(data.email)+'. It expires at '+when(expires)+' IST and works once.</p>'
       +'<code style="overflow-wrap:anywhere">'+esc(code)+'</code><p>Send the employee this link with the code</p><p>'+esc(location.origin+'/login?activate=1')+'</p>'+button('Done','close','primary'));
   });break;
 case 'movement-correction':
   save('manage/correction',{id:selected,field:data.field,time:Date.parse(data.time+':00+05:30'),reason:data.reason},r=>detail(r.id));break;
 case 'department-form':save('manage/department',data,()=>{$('dialog').close();notice('Department saved')});break;
 case 'worker':
 case 'assignment': {
   const rosterOnly=e.target.id==='worker';
   data.readPlants=formData.getAll('readPlant').map(Number);
   if(rosterOnly){data.email=selected;data.role='Employee'}
   const coordinator=data.role==='Employee' && data.coordinator==='on';
   save('manage/member',{...data,currentEmail:selected,rosterOnly,coordinator,shopFloor:data.shopFloor==='on'},()=>{
     $('dialog').close();plant=Number(data.plant);render();notice(rosterOnly?'Worker saved':'User assignment saved');
   });
   break;
 }
 case 'plant':save('manage/plant',{...data,plant},()=>{$('dialog').close();notice('Plant renamed')});break;
 case 'grant-role':
   save('manage/superadmin',data,({password})=>{
     if(!password){$('dialog').close();notice('Superadmin access revoked');return}
     modal('Superadmin granted','<p>Admin login · '+esc(data.code)+'</p><p>Share this separate admin password privately. It is displayed only once.</p><code>'+esc(password)+'</code><p>To replace it, revoke and grant the role again.</p>'+button('Done','close','primary'));
   },true);break;
 case 'super-action':
   save('manage/super-pass',{...data,id:selected},r=>{
     if(data.action==='delete'){$('dialog').close();notice('Pass deleted. History retained.')}
     else if(data.action==='restore'){$('dialog').close();notice('Pass restored to the register')}
     else detail(r.id);
   });break;
 case 'request':
    if(data.workerCode&&session.member.role==='HOD'){
      const separator=data.workerCode.indexOf(':');
      data.workerPlant=Number(data.workerCode.slice(0,separator));
      data.workerCode=data.workerCode.slice(separator+1);
    }
    save('passes',{...data,key:requestKey,due:Date.parse(data.due+':00+05:30')},r=>detail(r.id));break;
 case 'reject':save('action',{id:selected,action:'reject',stage:passes.find(p=>p.id===selected)?.stage,reason:data.reason},r=>detail(r.id));break;
}});
$('date').innerHTML=icon('calendar')+new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date());
let adminFilter=0,dateFrom='',dateTo='',departmentSearch='';
function resetRegister(){adminFilter=0;dateFrom=dateTo=status=search=''}
const activationLink=location.pathname==='/login'&&location.search==='?activate=1';
if(activationLink)history.replaceState(null,'','/login');
loginPage(location.pathname==='/admin'?'admin':activationLink?'activate':'staff','',true);
let syncing=false;
async function softRefresh(){
 if(syncing||!session||submitting||document.hidden||$('dialog').open||page==='HRMS integration'||lockIfIdle())return;
 syncing=true;
 try{await refresh(true)}finally{syncing=false}
}
setInterval(softRefresh,15000);
window.addEventListener('focus',softRefresh);
document.addEventListener('visibilitychange',softRefresh);
async function printPass(id) {
 const dialog=$('dialog');
 try {
   const latest=await api(session.manager?'manage/passes':'passes');
   if(!dialog.open||selected!==id)return;
   const p=latest.find(record=>record.id===id);
   if(!p)throw Error('This pass is no longer available to your account.');
   const date=d=>new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(d);
   const stamp=t=>t?date(t)+' · '+local(t).slice(11):'';
   const field=(label,value)=>'<div><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
   const decisions=p.history.filter(e=>e.decision==='approve'||e.label==='Approved by HOD');
   const record=e=>(e.stage==='authorization'?'Auth · ':e.role==='Superadmin'?'Admin · ':'HOD · ')+e.actor+' · '+stamp(e.time);
   const status=(p.stage==='authorization'?'PENDING AUTHORIZATION':p.stage==='hod'?'PENDING HOD':p.status.toUpperCase())+(p.paused?' · PLANT DISABLED':'');
   const qr=passQrSvg(passQrText(p,passId(p),plantName(p.plant),status,decisions,Date.now()));
   const output=document.createElement('article');
   output.id='print-pass';
   output.innerHTML='<div class="paper-head"><div class="paper-brand"><b>CHANDAN STEEL LTD.</b><span>'+esc(plantName(p.plant))+'</span></div>'
     +'<div class="paper-title"><div>Pass No. <b>'+esc(passId(p))+'</b></div><b>Employee Gate Pass</b><div>Date <b>'+esc(date(new Date(p.pass_date+'T00:00:00+05:30')))+'</b></div></div>'
     +'<div class="paper-qr">'+qr+'</div></div>'
     +'<div class="paper-fields paper-person">'+field('Employee name',p.name)+field('Employee code',p.employee_code)+field('Department',p.department)+'</div>'
     +'<div class="paper-fields paper-reason">'+field('Reason for exit',p.reason||'Restricted to employee and approvers')+'</div>'
     +'<div class="paper-fields paper-times">'+field('Out time (IST)',stamp(p.out_at))+field('Expected return (IST)',stamp(p.due))+field('In time (IST)',stamp(p.in_at))+'</div>'
     +'<div class="paper-fields paper-approval">'+field('Status',status)+field('Submitted by',p.history[0]?.actor)+field('Approval history',decisions.map(record).join('\n')||'No approval recorded')+'</div>'
     +'<div class="paper-notice">* This is a system-generated pass. No physical signature is required. *</div>';
   const logo=document.querySelector('.brand .company-logo').cloneNode();
   output.querySelector('.paper-brand').prepend(logo);
   await logo.decode();
   if(!dialog.open||selected!==id)return;
   document.body.append(output);
   // Size the text against the physical print cells before the browser opens its print dialog.
   const fit=el=>{
     const over=()=>el.scrollHeight>el.clientHeight||el.scrollWidth>el.clientWidth;
     let size=parseFloat(getComputedStyle(el).fontSize);
     while(over()&&size>9.5){size-=0.5;el.style.fontSize=size+'px'}
     return !over();
   };
   for(const el of output.querySelectorAll('.paper-fields strong,.paper-brand span')){
     if(fit(el))continue;
     const approvals=el.closest('.paper-approval')&&el.parentElement===el.parentElement.parentElement.lastElementChild;
     if(approvals&&decisions.length>1){
       el.textContent=decisions.length+' approvals · Latest: '+record(decisions.at(-1))+' (full history in app)';
       if(fit(el))continue;
     }
     const original=el.textContent;
     let length=original.length;
     do{length=Math.max(0,length-12);el.textContent=original.slice(0,length)+'… (see app)'}while(!fit(el)&&length);
   }
   dialog.close();
   const restore=()=>{
     output.remove();
     if(session&&selected===id&&!dialog.open)dialog.showModal();
   };
   window.addEventListener('afterprint',restore,{once:true});
   try{window.print()}catch(error){restore();throw error}
 } catch(error){$('error').textContent=error.message}
}
