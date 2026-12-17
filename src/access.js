'use strict';
let workspaceMode='',loginInfo,mappings=[],lockTimer,deadline=0,lastActivity=0,authVersion=0;
const accountSwitch='<a class="account-switch" target="_top" href="/signout-with-chatgpt?return_to=%2F">Use a different account</a>';
async function api(path,body){
 const headers={'X-Gate-Mode':workspaceMode||'staff'};
 const options={headers,cache:'no-store'};
 const version=authVersion;
 if(body){
   headers['Content-Type']='application/json';
   options.method='POST';
   options.body=JSON.stringify(body);
 }
 const res=await fetch('/api/'+path,options);
 if(!res.headers.get('content-type')?.includes('application/json'))throw Error('Reload to sign in again.');
 const data=await res.json();
 if(version!==authVersion)throw Error('Session ended.');
 if(res.status===401&&workspaceMode)void loginPage(workspaceMode,'Session expired. Sign in again.');
 if(!res.ok)throw Object.assign(new Error(data.error||'Request failed.'),{status:res.status});
 const until=Number(res.headers.get('X-Session-Until'));
 if(workspaceMode&&until>0){
   const remaining=Number(res.headers.get('X-Session-Remaining'));
   const next=remaining?Date.now()+remaining:until;
   if(!deadline||path==='activity'||next<deadline)deadline=next;
   clearTimeout(lockTimer);
   lockTimer=setTimeout(lockIfIdle,Math.max(1,deadline-Date.now()+1));
 }
 return data;
}
function lockIfIdle(){
 if(workspaceMode&&deadline&&Date.now()>=deadline){
   void loginPage(workspaceMode,'Session expired. Sign in again.');
   return true;
 }
 return false;
}
for(const event of ['pointerdown','keydown','wheel','touchstart']){
 document.addEventListener(event,e=>{
   if(!e.isTrusted||!workspaceMode||!loginInfo?.local||lockIfIdle()||Date.now()-lastActivity<30000)return;
   lastActivity=Date.now();
   api('activity',{}).catch(()=>{});
 },{capture:true,passive:true});
}
window.addEventListener('focus',lockIfIdle);
document.addEventListener('visibilitychange',lockIfIdle);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
async function loginPage(tab='staff',warning='',startup=false){
 const hint=startup?history.state?.gatepass:null;
 if(!startup&&history.state?.gatepass)history.replaceState(null,'');
 const version=++authVersion;
 ++loadVersion;
 const signOut=workspaceMode&&loginInfo?.local&&!warning;
 clearTimeout(lockTimer);
 deadline=lastActivity=0;
 clearTimeout(toastTimer);
 $('toast').className='';
 $('toast').textContent='';
 resetRegister();departmentSearch='';employeeSearch='';
 workspaceMode='';session=null;
 passes=[];deletedPasses=[];approvalRules=[];members=[];mappings=[];$('sync-status').textContent='';selected=null;status='';search='';page='';plant=1;
 if($('dialog').open)$('dialog').close();
 $('print-pass')?.remove();
 for(const key of ['workspace','account','navigation','primary','dialog','current-name','org','title','intro','path','mobile-nav'])$(key).replaceChildren();
 document.body.classList.add('signed-out');
 $('login').hidden=false;
 $('signin').textContent='Loading sign-in options…';
 try{
   if(signOut)await api('local/sign-out',{});
   const info=await api('login');
   if(version!==authVersion)return;
   loginInfo=info;
   const callback=location.hash==='#signed-in'&&tab==='admin';
   if(callback||location.hash==='#unavailable'){
     history.replaceState(null,'',location.pathname);
     if(!callback||info.resumeMode!=='admin')warning='Company sign-in failed. Check your administrator assignment and MFA with IT.';
   }
   // Browser history is optional. Only the server can select an authenticated mode.
   if(startup&&info.local&&tab!=='activate'&&!warning){
     const mode=info.resumeMode;
     const reload=performance.getEntriesByType('navigation')[0]?.type==='reload';
     if((mode==='admin'||mode==='staff')&&(reload||mode===tab||hint?.mode===mode)){
       return enterWorkspace(mode,hint?.mode===mode?hint:null);
     }
     if(hint&&!mode){
       history.replaceState(null,'');
       warning='Session expired. Sign in again.';
     }
   }
   showLogin(tab,warning);
 }catch(e){
   if(version!==authVersion)return;
   $('signin').innerHTML='<h1>Sign in</h1><p>'+esc(e.message)+'</p>'
     +(e.status===401?'<a class="primary" target="_top" href="/signin-with-chatgpt?return_to=%2F">Sign in with ChatGPT</a>':button('Retry','login-tab','secondary','staff'));
 }
}
function showLogin(tab,warning=''){
 const {owner,email,local}=loginInfo;
 const admin=tab==='admin',activate=tab==='activate';
 const title=admin?'Administrator access':activate?'Activate your account':'Sign in to Gatepass';
 document.title=title+' | Gatepass';
 let section='<h1>'+title+'</h1><p>'+(admin?'Use your administrator account.':activate?'Your code is valid for 15 minutes. Choose a password of 6 to 128 characters.':local?'Use your employee ID or plant gate ID and password.':'Open your assigned workspace.')+'</p>'
   +'<div class="entry-tabs" role="group" aria-label="Login type">'+['staff','admin'].map(id=>'<button type="button" data-act="login-tab" data-v="'+id+'" aria-pressed="'+(id===(activate?'staff':tab))+'" class="login-tab '+(id===(activate?'staff':tab)?'chosen':'')+'">'+icon(id)+(id==='staff'?'Staff login':'Admin login')+'</button>').join('')+'</div>'
   +(local?'':'<div class="verified"><span>Signed in as</span><strong>'+esc(email)+'</strong></div>');
 if(admin){
   if(local&&loginInfo.superadmin){
     section+='<form class="formgrid" id="superadmin-login">'+input('Username or employee ID','code','','text','autocomplete="username" maxlength="40"')+
       input('Password','password','','password','autocomplete="current-password" maxlength="128"')+
       '<button type="submit" class="primary">Sign in as Superadmin</button></form>';
   }
   section+=owner?(local?'<a class="primary wide-login" href="/auth/start">Sign in with Microsoft</a>':button('Continue as administrator','admin-enter','primary wide-login')):
     loginInfo.superadmin?'':'<p class="error">Contact IT to configure administrator access.</p>';
 }else if(local){
   section+='<form class="formgrid" id="staff-login">'+input('Employee ID or gate ID','code','','text','autocomplete="username" maxlength="40"')
    +(activate?input('Individual activation code','activation','','password','maxlength="32" autocomplete="one-time-code"')+
      input('New password','password','','password','minlength="6" maxlength="128" autocomplete="new-password"')+
      input('Confirm password','confirm','','password','maxlength="128" autocomplete="new-password"'):
      input('Password','password','','password','autocomplete="current-password" maxlength="128"'))
    +'<button type="submit" class="primary">'+(activate?'Activate and sign in':'Sign in')+'</button></form>'
    +(activate?button('Back to sign-in','login-tab','minimal','staff'):'');
 }else section+=button('Continue as staff','staff-enter','primary wide-login');
 if(!local)section+=accountSwitch;
 $('signin').innerHTML=section+'<p id="login-error" class="error" role="alert">'+esc(warning)+'</p>';
}
async function signInAccount(node){
 const admin=node.id==='superadmin-login';
 const submit=node.querySelector('.primary');
 if(submit.disabled)return;
 const error=$('login-error');
 submit.disabled=true;
 error.textContent='';
 try{
   const fields=Object.fromEntries(new FormData(node));
   if(fields.activation!==undefined&&fields.password!==fields.confirm)throw Error('Passwords must match.');
   delete fields.confirm;
   await api(admin?'local/superadmin':'local/sign-in',fields);
   if(!node.isConnected)return;
   node.reset();
   await enterWorkspace(admin?'admin':'staff');
 }catch(e){
   error.textContent=e.message;
   node.elements.password.value='';
   node.elements.password.focus();
 }finally{submit.disabled=false}
}
async function enterWorkspace(mode,resume=null){
 page=resume?.page||'';
 if(Number.isSafeInteger(resume?.plant))plant=resume.plant;
 status='';search='';selected=null;
 if($('dialog').open)$('dialog').close();
 workspaceMode=mode;
 if(!resume&&mode==='admin'&&loginInfo.local&&new URLSearchParams(location.search).get('section')==='hrms')page='HRMS integration';
 if(!resume&&mode==='admin'&&new URLSearchParams(location.search).get('section')==='gate-logins')page='Gate logins';
 await refresh();
 if(!session||workspaceMode!==mode)return;
 if(mode==='admin'&&!session.rootAdmin&&new URLSearchParams(location.search).get('section')==='gate-logins')
   notice('Only cslsuperadmin can manage gate logins.');
 $('login').hidden=true;
 $('signin').replaceChildren();
 document.body.classList.remove('signed-out');
}
function renderGateLogins(){
 heading('Gate logins','Choose a plant to generate or reset its gate password. Each password is shown once.');
 const rows=session.plants.map(p=>{
   const state=!p.enabled?'Plant disabled':p.gateEnabled?'Active':'Setup needed';
   const action=p.enabled?button(p.gateEnabled?'Manage login':'Set up gate login','gate-account',p.gateEnabled?'secondary':'primary',p.id):'Enable plant first';
   return '<tr><td><strong>'+esc(plantLabel(p))+'</strong></td><td><code>admin_'+esc(p.code.toLowerCase())+'</code></td><td>'+badge(state)+'</td><td>'+action+'</td></tr>';
 });
 $('workspace').innerHTML='<section class="panel admin-table">'+table(['Plant','Gate ID','Status','Actions'],rows,'')+'</section>';
}
function renderPlants(){
 heading('Plants',session.rootAdmin?'Manage locations and pause operations without losing pass history.':'Only cslsuperadmin can set up gate logins.',(session.rootAdmin?button('Gate logins','page','secondary','Gate logins'):'')+button('Add plant','plant-add','primary'));
 const rows=session.plants.map(p=>{
   const staff=members.filter(m=>m.plant===p.id&&m.enabled);
   const outside=passes.filter(v=>v.plant===p.id&&v.status==='Out').length;
   return '<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">'+esc(p.code)+'</small></td>'
    +'<td>'+staff.length+'</td><td>'+outside+' out</td><td>'+badge(p.enabled?'Active':'Disabled')+'</td>'
    +'<td><div class="plant-tools">'+button('Manage','plant-users','rowlink',p.id)
    +(p.enabled?button('Approvals','plant-approvals','rowlink',p.id):'')
    +(session.rootAdmin&&p.enabled?button(p.gateEnabled?'Gate login':'Set up gate login','gate-account','rowlink',p.id):'')
    +button('Rename','plant-name','rowlink',p.id)+button(p.enabled?'Disable':'Enable','plant-toggle','rowlink',p.id)+'</div></td></tr>';
 });
 $('workspace').innerHTML='<section class="panel admin-table">'+table(['Plant','Active staff','Currently out','Status','Actions'],rows,'')+'</section>';
}
function togglePlant(id){
 const item=session.plants.find(p=>p.id===Number(id));
 const label=item.enabled?'Disable plant':'Enable plant';
 const note=item.enabled?'Requests, approvals and exits will pause. Gate staff can still record returns.':'Resume requests, approvals and exits for this plant.';
 modal(label,form('plant-toggle','<strong>'+esc(plantLabel(item))+'</strong><p>'+note+'</p>'
   +'<input type="hidden" name="plant" value="'+item.id+'"><input type="hidden" name="enabled" value="'+(!item.enabled)+'">',label));
}
function activeHods(){
 return members.filter(m=>m.enabled&&m.hr_active!==0&&!isWorker(m)&&(m.role==='HOD'||m.reports)&&plantActive(m.plant));
}
let hodListId=0;
const hodTitle=h=>h.employee_code+' · '+h.name;
const hodLocation=h=>h.department+' · '+plantName(h.plant);
function routeRow(address=''){
 const h=activeHods().find(m=>m.email===address);
 const id='hod-options-'+(++hodListId);
 return '<div class="route-row"><label><span class="stage-number"></span>'+
   '<input class="hod-search" type="search" required role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="'+id+
   '" autocomplete="off" spellcheck="false" placeholder="Search employee code or name" value="'+esc(h?hodTitle(h):address)+'"></label>'+
   button('Remove','remove-stage','rowlink')+'<input type="hidden" name="approver" value="'+esc(address)+'">'+
   '<small class="hod-info" aria-live="polite">'+esc(h?hodLocation(h):address?'Unavailable HOD — choose a replacement':'')+'</small>'+
   '<div class="hod-options" role="listbox" aria-label="Eligible HODs" id="'+id+'" hidden></div></div>';
}
function closeHodList(input){
 input.setAttribute('aria-expanded','false');
 input.removeAttribute('aria-activedescendant');
 $(input.getAttribute('aria-controls')).hidden=true;
}
function setHod(input,h){
 const row=input.closest('.route-row');
 row.querySelector('[name=approver]').value=h?.email||'';
 input.setCustomValidity(h?'':'Choose an HOD from the results or enter an exact employee code.');
 row.querySelector('.hod-info').textContent=h?hodLocation(h):'';
}
function showHods(input,editing){
 const list=$(input.getAttribute('aria-controls'));
 const query=editing?input.value.trim().toUpperCase():'';
 const code=h=>h.employee_code.toUpperCase();
 const matches=activeHods().filter(h=>code(h).includes(query)||h.name.toUpperCase().includes(query));
 const rank=h=>code(h)===query?0:code(h).startsWith(query)?1:code(h).includes(query)?2:3;
 if(query)matches.sort((a,b)=>rank(a)-rank(b));
 const exact=matches.filter(h=>query&&code(h)===query);
 if(editing)setHod(input,exact.length===1?exact[0]:null);
 list.innerHTML=matches.map((h,i)=>'<div id="'+list.id+'-'+i+'" role="option" aria-selected="false" data-email="'+esc(h.email)+'">'+
   '<strong>'+esc(hodTitle(h))+'</strong><small class="sub">'+esc(hodLocation(h))+'</small></div>').join('')||
   '<div role="status">No eligible HOD found.</div>';
 list.hidden=false;
 list.scrollTop=0;
 input.removeAttribute('aria-activedescendant');
 input.setAttribute('aria-expanded','true');
}
function chooseHod(option){
 const input=option.closest('.route-row').querySelector('.hod-search');
 const h=activeHods().find(m=>m.email===option.dataset.email);
 if(!h)return;
 setHod(input,h);
 input.value=hodTitle(h);
 input.focus();
 closeHodList(input);
}
document.addEventListener('input',e=>{
 if(e.target.matches('.hod-search'))showHods(e.target,true);
});
document.addEventListener('mousedown',e=>{
 if(e.target.closest('.hod-options [role=option]'))e.preventDefault();
});
document.addEventListener('click',e=>{
 const option=e.target.closest('.hod-options [role=option]');
 if(option)chooseHod(option);
 else if(e.target.matches('.hod-search')){
   const selected=e.target.closest('.route-row').querySelector('[name=approver]').value;
   if(e.target.getAttribute('aria-expanded')==='false')showHods(e.target,!selected);
   if(selected)e.target.select();
 }
});
document.addEventListener('focusout',e=>{
 if(!e.target.matches('.hod-search')||!e.target.isConnected)return;
 const input=e.target;
 const email=input.closest('.route-row').querySelector('[name=approver]').value;
 const h=email&&activeHods().find(m=>m.email===email);
 if(h)input.value=hodTitle(h);
 closeHodList(input);
});
document.addEventListener('keydown',e=>{
 const input=e.target;
 if(!input.matches('.hod-search'))return;
 const list=$(input.getAttribute('aria-controls'));
 if(e.key==='Escape'&&!list.hidden){e.preventDefault();closeHodList(input);return}
 if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
 e.preventDefault();
 if(list.hidden){
   if(e.key==='Enter')return;
   showHods(input,!input.closest('.route-row').querySelector('[name=approver]').value);
 }
 const options=[...list.querySelectorAll('[role=option]')];
 if(!options.length)return;
 const current=options.findIndex(o=>o.getAttribute('aria-selected')==='true');
 if(e.key==='Enter'){chooseHod(options[Math.max(current,0)]);return}
 const next=options[current<0?(e.key==='ArrowDown'?0:options.length-1):(current+(e.key==='ArrowDown'?1:-1)+options.length)%options.length];
 if(current>=0)options[current].setAttribute('aria-selected','false');
 next.setAttribute('aria-selected','true');
 input.setAttribute('aria-activedescendant',next.id);
 next.scrollIntoView({block:'nearest'});
});
let approvalRules=[];
const ruleFor=key=>approvalRules.find(r=>r.scope_key.toLowerCase()===key.toLowerCase())?.rule_json;
const selectedRule=key=>JSON.parse(ruleFor(key)||'null');
function ruleNames(key){
 const rule=selectedRule(key);
 if(!rule)return '';
 const emails=rule.any||rule;
 return emails.map(email=>members.find(m=>m.email===email)?.employee_code||email).join(rule.any?' OR ':' AND ')||'Not required';
}
function approverChoices(type){
 return (type==='fallback'?activeHods():members).filter(m=>m.enabled&&m.hr_active!==0&&!isWorker(m)&&plantActive(m.plant));
}
function approverRow(address=''){
 const m=members.find(m=>m.email===address);
 return '<div class="route-row"><label>Approver<input type="search" required class="auth-lookup" placeholder="Employee code or name" autocomplete="off" list="choices-'+(++hodListId)+'" value="'+esc(m?hodTitle(m):address)+'"></label>'+
 button('Remove','remove-auth','rowlink')+'<datalist id="choices-'+hodListId+'"></datalist></div>';
}
function authorizationEditor(key,parent='',fallback=false){
 const saved=selectedRule(key),addresses=saved?.any||saved||[];
 const mode=saved===null?'inherit':!addresses.length?'off':saved.any?'any':'ordered';
 const inherit=parent?'Inherit · '+parent:'None';
 return '<fieldset class="auth-editor" data-kind="'+(fallback?'fallback':'authorization')+'"><legend>'+
   (fallback?'Fallback HOD':'Authorization approval')+'</legend><p class="small-note">'+
   (fallback?'Used only when no individual, reporting or department HOD is assigned.':'A separate decision after HOD approval. Choose any active employee with a login.')+
   '</p><label>Approval rule<select class="auth-mode">'+opts([['inherit',inherit],...(parent?[['off','Not required']]:[]),['ordered','AND — All in order'],['any','OR — Any one']],mode)+'</select></label>'+
   '<div class="auth-rows">'+addresses.map(a=>approverRow(a)).join('')+'</div>'+
   button(fallback?'Add fallback HOD':'Add authorization approver','add-auth','secondary')+'</fieldset>';
}
function readApprovalEditors(form,data){
 for(const editor of form.querySelectorAll('.auth-editor')){
   const type=editor.dataset.kind,mode=editor.querySelector('select').value;
   if(mode==='inherit'){data[type]=null;continue}
   const options=approverChoices(type);
   const addresses=[...editor.querySelectorAll('.auth-lookup')].map(input=>{
     const matches=options.filter(m=>searchable(hodTitle(m))===searchable(input.value)||searchable(m.employee_code)===searchable(input.value));
     if(matches.length!==1)throw Error('Select an active approver by name or employee code.');
     return matches[0].email;
   });
   if(!addresses.length&&mode!=='off')throw Error('Add an approver or select another rule.');
   data[type]={mode,addresses};
 }
}
function routeEditor(route,personal=false){
 const addresses=route.any??route;
 return '<fieldset id="approval-route"><legend>'+(personal?'Individual approval order':'HOD approval order')+'</legend>'
   +'<p class="small-note">'+(personal?'Leave empty to use the reporting HOD, then the department HOD or plant fallback.':'Used when no personal override or reporting HOD is available.')
   +' Changes apply to pending and new passes.</p>'
   +'<div id="approval-rule"><label>Approval rule<select name="approvalMode" id="approval-mode">'+
      opts([['ordered','AND — All HODs in order'],['any','OR — Any one HOD']],route.any?'any':'ordered')+
      '</select></label><p id="approval-help" class="small-note"></p></div>'
   +'<div id="route-rows">'+addresses.map(routeRow).join('')+'</div>'
   +button('Add HOD','add-stage','secondary')+'</fieldset>';
}
function numberStages(){
 const labels=document.querySelectorAll('.stage-number');
 const any=$('approval-mode')?.value==='any';
 if($('approval-rule')){
   $('approval-rule').hidden=labels.length<2;
   $('approval-help').textContent=any?'All listed HODs can act immediately. One decision completes this stage.':'Each HOD must approve before the next HOD can act.';
 }
 labels.forEach((e,i)=>e.textContent=(i&&any?'OR · ':'')+'HOD '+(i+1));
}
function departmentList(id=plant){
 const names=new Map();
 const staff=members.filter(m=>m.plant===id&&m.enabled);
 for(const m of staff){
   const key=m.department.toLowerCase();
   if(!names.has(key))names.set(key,{name:m.department,people:[]});
   names.get(key).people.push(m);
 }
 for(const d of mappings.filter(d=>d.plant===id)){
   const key=d.name.toLowerCase();
   names.set(key,{...d,people:names.get(key)?.people||[]});
 }
 return [...names.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(d=>{
   const route=d.approvers?JSON.parse(d.approvers):d.plant?(d.hod_email?[d.hod_email]:[])
     :d.people.filter(m=>m.role==='HOD').map(m=>m.email);
   const addresses=route.any??route;
   return {...d,id,addresses,any:!!route.any||(!d.plant&&addresses.length>1)};
 });
}
function renderDepartments(){
 heading('Departments & HODs','Search across plants by employee, HOD or department.',plantActive(plant)?button('Add department','department','primary'):'');
 $('workspace').innerHTML='<section class="panel admin-table"><div class="panel-head dept-tools">'+plantSelect()+
   '<div class="lookup">'+icon('search')+'<input type="search" class="search" id="department-search" aria-label="Search departments and people across all plants" placeholder="Employee code, name or department" value="'+esc(departmentSearch)+'"></div></div><div id="department-results"></div></section>';
 renderDepartmentRows();
}
function renderDepartmentRows(){
 const query=departmentSearch.trim().toLowerCase();
 const byEmail=new Map(members.map(m=>[m.email,m]));
 const matches=m=>m&&[m.name,m.employee_code,m.email].some(v=>v?.toLowerCase().includes(query));
 const data=query?session.plants.flatMap(p=>departmentList(p.id)):departmentList();
 const rows=[];
 for(const d of data){
   const people=query?d.people.filter(matches):[];
   if(query&&!people.length&&!d.name.toLowerCase().includes(query)&&!d.addresses.some(e=>matches(byEmail.get(e))))continue;
   const gaps=d.people.filter(m=>!m.approvers&&!m.hr_manager&&!d.addresses.length&&!ruleFor('fallback:'+d.id)).length;
   const chain=d.addresses.map((email,i)=>{
     const person=byEmail.get(email);
     return '<div>'+(d.any?'':(i+1)+'. ')+(person?esc(hodTitle(person))+' · '+esc(plantName(person.plant)):'')+
       (!person?.enabled||!plantActive(person.plant)||!(person.role==='HOD'||person.reports)?'<span class="warn"> Unavailable HOD</span>':'')+'</div>';
   }).join('');
   rows.push('<tr><td><strong>'+esc(d.name)+'</strong>'+(query?'<small class="sub">'+esc(plantName(d.id))+'</small>':'')+'</td><td>'+d.people.length+
     people.slice(0,4).map(m=>'<small class="sub">'+esc(hodTitle(m))+'</small>').join('')+(people.length>4?'<small class="sub">+'+(people.length-4)+' more</small>':'')+'</td><td>'+
     (d.addresses.length>1?'<strong>'+(d.any?'OR — Any one HOD':'AND — All HODs in order')+'</strong>':'')+
     (chain||esc(ruleNames('fallback:'+d.id))||(gaps?'<span class="warn">'+gaps+' need a department HOD</span>':'Reporting HOD'))+(!d.plant&&d.addresses.length>1?'<small class="sub">Until configured</small>':'')+
     '</td><td data-plant="'+d.id+'">'+(plantActive(d.id)?button('Assign HOD','department','rowlink',d.name):'Disabled')+'</td></tr>');
 }
 $('department-results').innerHTML=(query?'<p class="dept-count">'+rows.length+' departments across all plants</p>':'')+
   table(['Department','Staff','Approval order','Mapping'],rows,query?'No department or person matches this search.':'Add a department or assign users to this plant.');
}
function editDepartment(name,id=plant){
 const d=departmentList(id).find(d=>d.name===name);
 const fields='<input type="hidden" name="plant" value="'+id+'"><p>'+esc(plantName(id))+'</p>'+input('Department name','name',name,'text',name?'readonly':'maxlength="80"')
   +routeEditor(d?.any?{any:d.addresses}:d?.addresses||[])
   +authorizationEditor('department:'+id+':'+name.toLowerCase(),ruleNames('plant:'+id)||'Plant default');
 modal(name?'Assign HOD':'Add department',form('department-form',fields,'Save department'));
 numberStages();
}
function adminDashboard(){
 const staff=members.filter(m=>m.enabled);
 const enabled=session.plants.filter(p=>p.enabled).length;
 const now=Date.now(),day=today();
 const out=passes.filter(p=>p.status==='Out'),pending=passes.filter(p=>p.status==='Pending');
 const late=out.filter(p=>p.due<now).sort((a,b)=>a.due-b.due);
 const returned=passes.filter(p=>p.in_at&&local(p.in_at).slice(0,10)===day);
 heading('Admin overview',enabled+' active plants · '+staff.length.toLocaleString('en-IN')+' active staff · Plant time (IST)',(session.superadmin?button('＋ New pass','new','secondary'):'')+button('Open register','page','primary','Pass register'));
 const cards=[['Pending approval',pending.length,'Review requests','clock','Pending'],['Currently out',out.length,'View exits','exit','Out'],['Overdue',late.length,'Past expected return','clock','Overdue'],['Returned today',returned.length,'View returns','back','Returned today']];
 const kpis=cards.map(([label,count,caption,symbol,key])=>'<button class="dash-card" data-act="dash-filter" data-v="'+key+'"><span>'+label+'</span>'+icon(symbol)+'<b>'+count+'</b><small>'+caption+' →</small></button>').join('');
 const week=Array.from({length:7},(_,i)=>{
   const date=local(now-(6-i)*86400000).slice(0,10);
   return {date,exits:passes.filter(p=>p.out_at&&local(p.out_at).startsWith(date)).length,returns:passes.filter(p=>p.in_at&&local(p.in_at).startsWith(date)).length};
 });
 const peak=Math.max(1,...week.flatMap(d=>[d.exits,d.returns]));
 const bars=week.map(d=>'<div class="dash-day" title="'+d.date+'"><div>'+[d.exits,d.returns].map((n,i)=>'<i aria-label="'+n+(i?' returns':' exits')+'" style="height:'+Math.max(2,Math.round(n*90/peak))+'px"><b>'+n+'</b></i>').join('')+'</div><span>'+(d.date===day?'Today':new Date(d.date).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'}))+'</span></div>').join('');
 const queue=[...late,...pending.slice().sort((a,b)=>a.updated-b.updated)].slice(0,4);
 const alerts=queue.map(p=>'<button class="dash-item" data-act="detail" data-v="'+p.id+'"><span><strong>'+esc(p.name)+'</strong><small>'+esc(plantName(p.plant))+' · '+passId(p)+'</small></span>'+badge(p.status==='Out'?'Overdue':'Pending')+'</button>').join('');
 const totals=session.plants.map(p=>({p,staff:staff.filter(m=>m.plant===p.id).length,
   pending:pending.filter(m=>m.plant===p.id).length,out:out.filter(m=>m.plant===p.id).length,
   late:late.filter(m=>m.plant===p.id).length,returned:returned.filter(m=>m.plant===p.id).length}));
 const rows=totals.sort((a,b)=>b.late-a.late||b.pending-a.pending||b.out-a.out||b.staff-a.staff).map(({p,staff,pending,out,late,returned})=>
   '<tr><td><span class="plantcode">'+esc(p.code)+'</span><strong>'+esc(p.name)+'</strong>'+(p.enabled?'':'<small class="sub">Disabled</small>')+'</td><td>'+staff+'</td><td>'+pending+'</td><td>'+out+'</td><td class="'+(late?'warn':'')+'">'+late+'</td><td>'+returned+'</td><td>'+button('Register','dash-plant','rowlink',p.id)+button('Staff','plant-users','rowlink',p.id)+'</td></tr>');
 $('workspace').innerHTML='<div class="dash-kpis">'+kpis+'</div><div class="dash-panels"><section class="panel"><div class="panel-head"><div><h2>Gate movements</h2><p>Last 7 days</p></div><div class="dash-key">Exits <span>Returns</span></div></div><div class="dash-chart">'+bars+'</div></section>'+
   '<section class="panel"><div class="panel-head"><h2>Needs attention</h2>'+button('Approvals','page','rowlink','Approvals')+'</div>'+(alerts||'<p class="dash-empty">No overdue returns or pending approvals.</p>')+'</section></div>'+
   '<section class="panel admin-table"><div class="panel-head"><h2>Activity by plant</h2>'+button('Manage plants','page','secondary','Plants')+'</div>'+table(['Plant','Staff','Pending','Out','Overdue','Back today','View'],rows,'')+'</section>';
}
