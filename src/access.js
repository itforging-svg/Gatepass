'use strict';
// Live and trial workspaces have separate server scopes. Admin verification
// stays in this tab's memory and is cleared on exit or refresh.
let staffToken='';
let workspaceMode='', trialRole='', adminProof='', loginInfo, mappings=[];
const trialAccounts=[
 ['employee','Employee','Dinesh Shah','Request your own pass'],
 ['coordinator','Coordinator','Sejal Mehta','Request for a worker'],
 ['hod','Department HOD','Rajesh Patel','Request a pass or review approvals'],
 ['alternate','Alternate HOD','Mira Desai','Review requests submitted by the HOD'],
 ['gate','Gate staff','Kiran Singh','Record OUT and IN']
];
const accountSwitch='<a class="account-switch" target="_top" href="/signout-with-chatgpt?return_to=%2F">Use a different account</a>';
async function api(path,body){
 const headers={'X-Gate-Mode':workspaceMode||'staff'};
 if(staffToken && workspaceMode==='staff')headers['X-Gate-Session']=staffToken;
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
 if(staffToken){
   const logout=api('local/sign-out',{}).catch(()=>{});
   staffToken='';
   await logout;
 }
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
 const {owner,email,salt,local}=loginInfo;
 const trial=tab==='trial',admin=tab==='admin';
 document.title=(trial?'Test accounts':admin?'Admin login':'Staff login')+' | Gatepass';
 let section='';
 if(trial&&owner){
   section='<h1>Test the flow</h1><p>Start as an employee or coordinator. Switch to the HOD and gate accounts to complete the same pass.</p>'
    +'<div class="trial-roles">'+trialAccounts.map(([id,role,name,task])=>
      '<button type="button" class="trial-choice" data-act="trial" data-v="'+id+'"><strong>'+role+'</strong><span>'+name+'</span><small>'+task+'</small></button>').join('')+'</div>'
    +'<p class="small-note">Sample requests are stored separately from the live register.</p>'+button('Back to login','login-tab','minimal','staff');
 }else{
   section='<h1>'+(admin?'Administrator access':'Sign in to Gatepass')+'</h1><p>'+(admin?'Manage plants, staff and approvals.':local?'Enter your employee ID and password to continue.':'Open the workspace assigned to your Site account.')+'</p>'
    +'<div class="entry-tabs" role="group" aria-label="Login type">'+['staff','admin'].map(id=>'<button type="button" data-act="login-tab" data-v="'+id+'" aria-pressed="'+(id===tab)+'" class="login-tab '+(id===tab?'chosen':'')+'">'+icon(id)+(id==='staff'?'Staff login':'Admin login')+'</button>').join('')+'</div>'
    +(local?'':'<div class="verified"><span>Signed in to this Site as</span><strong>'+esc(email)+'</strong></div>');
   if(admin&&owner){
     section+='<form class="formgrid" id="admin-login">'+passwordFields(!salt)
       +'<button class="primary">'+(salt?'Sign in as admin':'Create admin password')+'</button></form>';
   }else if(admin){
     section+='<p class="error">Admin login requires the Site owner account.</p>';
   }else if(local){
     section+='<form class="formgrid" id="staff-login">'
       +input('Employee ID','code','','text','autocomplete="username" maxlength="40" placeholder="CHFOR02633"')
       +input('Password','password','','password','autocomplete="current-password" maxlength="128" placeholder="Enter password"')
       +'<button class="primary">Sign in '+icon('arrow')+'</button></form>';
   }else{
     section+=button('Continue as staff','staff-enter','primary wide-login');
   }
   if(!local)section+=accountSwitch;
   if(owner)section+='<div class="trial-entry"><span>Using sample accounts?</span>'+button('Test the flow','login-tab','rowlink','trial')+'</div>';
 }
 $('signin').innerHTML=section+'<p id="login-error" class="error" role="alert">'+esc(warning)+'</p>';
}
async function signInStaff(node){
 const submit=node.querySelector('.primary');
 const caption=submit.innerHTML;
 if(submit.disabled)return;
 const error=$('login-error');
 submit.disabled=true;
 submit.textContent='Signing in…';
 error.textContent='';
 try{
   const fields=Object.fromEntries(new FormData(node));
   if(fields.newPassword!==fields.confirm)throw Error('Passwords must match.');
   delete fields.confirm;
   if(node.id==='first-login')fields.password='123456';
   const result=await api('local/sign-in',fields);
   if(!node.isConnected)return;
   if(result.mustChange){
     $('signin').innerHTML='<h1>Set your password</h1><p>Replace your temporary password with a personal one of 12 to 128 characters.</p>'
       +'<form id="first-login" class="formgrid">'+input('Employee ID','code',fields.code,'text','readonly autocomplete="username"')
       +input('New password','newPassword','','password','minlength="12" maxlength="128" autocomplete="new-password"')
       +input('Confirm password','confirm','','password','minlength="12" maxlength="128" autocomplete="new-password"')
       +'<button class="primary">Save and sign in</button></form><p id="login-error" class="error" role="alert"></p>'
       +button('Back to login','login-tab','minimal','staff');
     $('first-login').elements.newPassword.focus();
     return;
   }
   staffToken=result.token;
   node.reset();
   await enterWorkspace('staff');
 }catch(e){
   error.textContent=e.message;
   const field=node.elements.password||node.elements.confirm;
   field.value='';
   field.focus();
 }finally{
   submit.disabled=false;
   submit.innerHTML=caption;
 }
}
async function enterWorkspace(mode,key='',openId){
 page='';status='';search='';selected=null;
 if($('dialog').open)$('dialog').close();
 workspaceMode=mode;trialRole=key;
 if(mode!=='admin')adminProof='';
 if(mode==='admin'&&loginInfo.local&&new URLSearchParams(location.search).get('section')==='hrms')page='HRMS integration';
 if(mode==='trial')page=['hod','alternate'].includes(key)?'Approvals':key==='gate'?'Gate desk':'Overview';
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
 heading('Plants','Manage locations and pause operations without losing pass history.',button('Add plant','plant-add','primary'));
 const rows=session.plants.map(p=>{
   const staff=members.filter(m=>m.plant===p.id&&m.enabled);
   const outside=passes.filter(v=>v.plant===p.id&&v.status==='Out').length;
   return '<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">'+esc(p.code)+'</small></td>'
    +'<td>'+staff.length+'</td><td>'+outside+' out</td><td>'+badge(p.enabled?'Active':'Disabled')+'</td>'
    +'<td><div class="plant-tools">'+button('Manage','plant-users','rowlink',p.id)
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
 return members.filter(m=>m.enabled&&m.role==='HOD'&&plantActive(m.plant));
}
function routeRow(address=''){
 const choices=activeHods().map(h=>[h.email,h.name+' · '+h.employee_code+' · '+h.department+' · '+plantName(h.plant)]);
 if(address&&!choices.some(([email])=>email===address))choices.push([address,address+' (unavailable)']);
 return '<div class="route-row"><label><span class="stage-number"></span><select name="approver" required>'
   +opts([['','Choose an HOD'],...choices],address)+'</select></label>'+button('Remove','remove-stage','rowlink')+'</div>';
}
function routeEditor(addresses,personal=false){
 return '<fieldset id="approval-route"><legend>'+(personal?'Individual approval order':'HOD approval order')+'</legend>'
   +'<p class="small-note">'+(personal?'Leave empty to use the department’s approval order.':'Every listed HOD must approve in order. An empty list leaves approval to the admin.')
   +' Changes apply to pending and new passes.</p><div id="route-rows">'+addresses.map(routeRow).join('')+'</div>'
   +button('Add HOD','add-stage','secondary')+'</fieldset>';
}
function numberStages(){
 document.querySelectorAll('.stage-number').forEach((e,i)=>e.textContent='HOD '+(i+1));
}
function departmentList(){
 const names=new Map();
 const active=members.filter(m=>m.plant===plant&&m.enabled);
 for(const m of active)names.set(m.department.toLowerCase(),{name:m.department});
 for(const d of mappings.filter(d=>d.plant===plant))names.set(d.name.toLowerCase(),d);
 return [...names.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(d=>{
   const inDept=m=>m.department.toLowerCase()===d.name.toLowerCase();
   const addresses=d.approvers?JSON.parse(d.approvers):d.plant?(d.hod_email?[d.hod_email]:[])
     :active.filter(m=>m.role==='HOD'&&inDept(m)).map(m=>m.email);
   return {...d,addresses,count:active.filter(inDept).length};
 });
}
function renderDepartments(){
 const enabled=plantActive(plant);
 heading('Departments & HODs','Assign approvers from any active plant or department.',enabled?button('Add department','department','primary'):'');
 const heads=activeHods();
 const rows=departmentList().map(d=>{
   const chain=d.addresses.map((email,i)=>{
     const person=heads.find(m=>m.email===email);
     return '<div>'+ (i+1)+'. '+(person?esc(person.name)+' · '+esc(plantName(person.plant)):'<span class="warn">Unavailable HOD</span>')+'</div>';
   }).join('');
   return '<tr><td><strong>'+esc(d.name)+'</strong></td><td>'+d.count+'</td><td>'
    +(chain||'<span class="warn">Admin only</span>')+(!d.plant&&d.addresses.length>1?'<small class="sub">Any listed HOD until configured</small>':'')
    +'</td><td>'+(enabled?button('Assign HOD','department','rowlink',d.name):'Disabled')+'</td></tr>';
 });
 $('workspace').innerHTML='<section class="panel admin-table"><div class="panel-head">'+plantSelect()+'</div>'+table(['Department','Staff','Approval order','Mapping'],rows,'Add a department or assign users to this plant.')+'</section>';
}
function editDepartment(name){
 const d=departmentList().find(d=>d.name===name);
 const fields='<p>'+esc(plantName(plant))+'</p>'+input('Department name','name',name,'text',name?'readonly':'maxlength="80"')
   +routeEditor(d?.addresses||[]);
 modal(name?'Assign HOD':'Add department',form('department-form',fields,'Save department'));
 numberStages();
}
function adminDashboard(){
 const active=members.filter(m=>m.enabled);
 heading('Admin overview','Live gate passes and staffing across all '+session.plants.length+' plants.',button('Review approvals','page','primary','Approvals'));
 const counts=metrics([['Currently out',passes.filter(p=>p.status==='Out').length,'Across all plants'],['Pending',passes.filter(p=>p.status==='Pending').length,'Awaiting a decision'],['Active staff',active.length,'Including shop-floor workers']]);
 const rows=session.plants.map(p=>{
   const staff=active.filter(u=>u.plant===p.id);
   const list=passes.filter(v=>v.plant===p.id);
   return '<tr><td><span class="plantcode">'+esc(p.code)+'</span><strong>'+esc(p.name)+'</strong>'+(p.enabled?'':'<small class="sub">Disabled</small>')+'</td><td>'+staff.length+'</td><td>'+list.filter(v=>v.status==='Pending').length+'</td><td>'+list.filter(v=>v.status==='Out').length+'</td><td>'+button('Manage','plant-users','rowlink',p.id)+'</td></tr>';
 });
 $('workspace').innerHTML=counts+'<section class="panel admin-table"><div class="panel-head"><h2>Plant overview</h2>'+button('Manage plants','page','secondary','Plants')+'</div>'+table(['Plant','Staff','Pending','Out','Access'],rows,'')+'</section>';
}