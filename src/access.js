'use strict';
// Live and trial workspaces have separate server scopes. Admin verification
// stays in this tab's memory and is cleared on exit or refresh.
let workspaceMode='', trialRole='', adminProof='', loginInfo, mappings=[];
const trialAccounts=[
 ['employee','Employee','Dinesh Shah','Request your own pass'],
 ['coordinator','Coordinator','Sejal Mehta','Request for a worker'],
 ['hod','Department HOD','Rajesh Patel','Approve or reject'],
 ['gate','Gate staff','Kiran Singh','Record OUT and IN']
];
const accountSwitch='<a class="account-switch" target="_top" href="/signout-with-chatgpt?return_to=%2F">Use a different account</a>';
async function api(path,body){
 const headers={'X-Gate-Mode':workspaceMode||'staff'};
 if(workspaceMode==='admin' && adminProof)headers['X-Gate-Admin']=adminProof;
 if(workspaceMode==='trial')headers['X-Gate-Trial']=trialRole;
 const options={headers,cache:'no-store'};
 if(body){
   headers['Content-Type']='application/json';
   options.method='POST';
   options.body=JSON.stringify(body);
 }
 const res=await fetch('/api/'+path,options);
 if(!res.headers.get('content-type')?.includes('application/json'))throw Error('Your Site session has expired. Reload to sign in again.');
 const data=await res.json();
 if(!res.ok)throw Object.assign(new Error(data.error||'Request failed.'),{status:res.status});
 return data;
}
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
async function passwordProof(password,salt){
 const encoder=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations:600000},key,256);
 return hex(new Uint8Array(bits));
}
function passwordFields(create){
 const attributes=' minlength="12" maxlength="128" autocomplete="'+(create?'new-password':'current-password')+'"';
 return input(create?'New admin password':'Admin password','password','','password',attributes)
   +(create?'<p class="small-note">Use at least 12 characters.</p>'+input('Confirm password','repeat','','password',attributes):'');
}
async function loginPage(tab='staff',warning=''){
 ++loadVersion;
 clearTimeout(toastTimer);
 $('toast').className='';
 adminFilter=0;
 workspaceMode='';trialRole='';adminProof='';session=null;
 passes=[];members=[];mappings=[];selected=null;status='';search='';page='';plant=1;
 if($('dialog').open)$('dialog').close();
 for(const key of ['workspace','account','navigation','primary','dialog'])$(key).replaceChildren();
 document.body.classList.add('signed-out');
 $('login').hidden=false;
 $('signin').textContent='Loading sign-in options…';
 try{
   loginInfo=await api('login');
   showLogin(tab,warning);
 }catch(e){
   $('signin').innerHTML='<h1>Sign in</h1><p>'+esc(e.message)+'</p>'
     +(e.status===401?'<a class="primary" target="_top" href="/signin-with-chatgpt?return_to=%2F">Sign in with ChatGPT</a>':button('Retry','login-tab','secondary','staff'));
 }
}
function showLogin(tab,warning=''){
 const {owner,email,salt}=loginInfo;
 const trial=tab==='trial',admin=tab==='admin';
 let section='';
 if(trial&&owner){
   section='<h1>Test the flow</h1><p>Start as an employee or coordinator. Switch to the HOD and gate accounts to complete the same pass.</p>'
    +'<div class="trial-roles">'+trialAccounts.map(([id,role,name,task])=>
      '<button type="button" class="trial-choice" data-act="trial" data-v="'+id+'"><strong>'+role+'</strong><span>'+name+'</span><small>'+task+'</small></button>').join('')+'</div>'
    +'<p class="small-note">Sample requests are stored separately from the live register.</p>'+button('Back to login','login-tab','minimal','staff');
 }else{
   section='<div class="entry-tabs">'+['staff','admin'].map(id=>button(id==='staff'?'Staff login':'Admin login','login-tab','login-tab '+(id===tab?'chosen':''),id)).join('')+'</div>'
    +'<h1>'+(admin?'Admin login':'Staff login')+'</h1><p>'+(admin?'Manage all nine plants, staff access and HOD assignments.':'Open the workspace assigned to your Site account.')+'</p>'
    +'<div class="verified"><span>Signed in to this Site as</span><strong>'+esc(email)+'</strong></div>';
   if(admin&&owner){
     section+='<form class="formgrid" id="admin-login">'+passwordFields(!salt)
       +'<button class="primary">'+(salt?'Sign in as admin':'Create admin password')+'</button></form>';
   }else if(admin){
     section+='<p class="error">Admin login requires the Site owner account.</p>';
   }else{
     section+=button('Continue as staff','staff-enter','primary wide-login');
   }
   section+=accountSwitch;
   if(owner)section+='<div class="trial-entry"><div><strong>Try a gate pass</strong><p>Use sample accounts for every step.</p></div>'+button('Test the flow','login-tab','secondary','trial')+'</div>';
 }
 $('signin').innerHTML=section+'<p id="login-error" class="error" role="alert">'+esc(warning)+'</p>';
}
async function enterWorkspace(mode,key='',openId){
 page='';status='';search='';selected=null;
 if($('dialog').open)$('dialog').close();
 workspaceMode=mode;trialRole=key;
 if(mode!=='admin')adminProof='';
 if(mode==='trial')page=key==='hod'?'Approvals':key==='gate'?'Gate desk':'Overview';
 await refresh();
 if(!session||workspaceMode!==mode)return;
 $('login').hidden=true;
 $('signin').replaceChildren();
 document.body.classList.remove('signed-out');
 if(openId)detail(openId);
}
async function verifyAdmin(formNode,change){
 const fields=new FormData(formNode);
 const create=change||!loginInfo.salt;
 const error=change?$('error'):$('login-error');
 const submit=formNode.querySelector('button[type="submit"]')||formNode.querySelector('.primary');
 if(create&&fields.get('password')!==fields.get('repeat')){error.textContent='Passwords must match.';return}
 const caption=submit.textContent;
 submit.disabled=true;submit.textContent='Verifying…';
 try{
   const salt=create?hex(crypto.getRandomValues(new Uint8Array(16))):loginInfo.salt;
   const proof=await passwordProof(fields.get('password'),salt);
   if(!formNode.isConnected)return;
   workspaceMode='admin';
   if(create)await api(change?'manage/password':'admin/setup',{salt,proof});
   adminProof=proof;loginInfo.salt=salt;
   formNode.reset();
   if(change){$('dialog').close();notice('Admin password changed');return}
   await enterWorkspace('admin');
 }catch(e){
   error.textContent=e.message;
   if(!change){workspaceMode='';adminProof=''}
 }finally{submit.disabled=false;submit.textContent=caption}
}
function renderPlants(){
 heading('Plants','Select a plant to manage its staff or update its name.');
 const rows=session.plants.map(p=>{
   const staff=members.filter(m=>m.plant===p.id&&m.enabled);
   const outside=passes.filter(v=>v.plant===p.id&&v.status==='Out').length;
   return '<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">Plant '+String(p.id).padStart(2,'0')+'</small></td><td>'+staff.length+'</td><td>'+outside+' out</td><td>'+button('Rename','plant-name','rowlink',p.id)+'</td><td>'+button('Manage','plant-users','rowlink',p.id)+'</td></tr>';
 });
 $('workspace').innerHTML='<section class="panel admin-table">'+table(['Plant','Active staff','Currently out','Name','Staff'],rows,'')+'</section>';
}
function departmentList(){
 const names=new Map();
 const active=members.filter(m=>m.plant===plant&&m.enabled);
 for(const m of active)names.set(m.department.toLowerCase(),{name:m.department});
 for(const d of mappings.filter(d=>d.plant===plant))names.set(d.name.toLowerCase(),d);
 return [...names.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(d=>{
   const inDept=m=>m.department.toLowerCase()===d.name.toLowerCase();
   const heads=active.filter(m=>m.role==='HOD'&&(d.plant?m.email===d.hod_email:inDept(m)));
   return {...d,heads,count:active.filter(inDept).length};
 });
}
function renderDepartments(){
 heading('Departments & HODs','One HOD can cover several departments in the same plant.',button('Add department','department','primary'));
 const rows=departmentList().map(d=>'<tr><td><strong>'+esc(d.name)+'</strong></td><td>'+d.count+'</td><td>'
   +(d.heads.length?esc(d.heads.map(m=>m.name).join(', ')):'<span class="warn">Unassigned</span>')
   +'</td><td>'+button('Assign HOD','department','rowlink',d.name)+'</td></tr>');
 $('workspace').innerHTML='<section class="panel admin-table"><div class="panel-head">'+plantSelect()+'</div>'+table(['Department','Staff','Approver','Mapping'],rows,'Add a department or assign users to this plant.')+'</section>';
}
function editDepartment(name){
 const d=departmentList().find(d=>d.name===name);
 const heads=members.filter(m=>m.plant===plant&&m.enabled&&m.role==='HOD');
 const pairs=[['','Unassigned'],...heads.map(m=>[m.email,m.name+' · '+m.employee_code])];
 const fields='<p>'+esc(plantName(plant))+'</p>'+input('Department name','name',name,'text',name?'readonly':'maxlength="80"')
   +'<label>Department HOD<select name="hod" aria-label="Department HOD">'+opts(pairs,d?.heads[0]?.email||'')+'</select></label>'
   +'<p class="small-note">An unassigned department has no approver. Add an active HOD under Users & workers first.</p>';
 modal(name?'Assign HOD':'Add department',form('department-form',fields,'Save department'));
}
function adminDashboard(){
 const active=members.filter(m=>m.enabled);
 heading('Admin overview','Live gate passes and staffing across all nine plants.',button('Test the flow','test-start','secondary'));
 const counts=metrics([['Currently out',passes.filter(p=>p.status==='Out').length,'Across all plants'],['Pending',passes.filter(p=>p.status==='Pending').length,'Awaiting HOD approval'],['Active staff',active.length,'Including shop-floor workers']]);
 const rows=session.plants.map(p=>{
   const staff=active.filter(u=>u.plant===p.id);
   const list=passes.filter(v=>v.plant===p.id);
   return '<tr><td><strong>'+esc(p.name)+'</strong></td><td>'+staff.length+'</td><td>'+list.filter(v=>v.status==='Pending').length+'</td><td>'+list.filter(v=>v.status==='Out').length+'</td><td>'+button('Manage','plant-users','rowlink',p.id)+'</td></tr>';
 });
 $('workspace').innerHTML=counts+'<section class="panel admin-table"><div class="panel-head"><h2>Plant overview</h2>'+button('Manage plants','page','secondary','Plants')+'</div>'+table(['Plant','Staff','Pending','Out','Access'],rows,'')+'</section>';
}
