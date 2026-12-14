'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleLabel={Employee:'Employee',HOD:'Department HOD',Gate:'Gate staff'};
const isWorker = member => member.email.startsWith('worker:');
const roleName = member => member.coordinator ? 'Department coordinator' : roleLabel[member.role];
const when=t=>t?new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kolkata'}).format(t):'—';
const local=t=>new Date(t+19800000).toISOString().slice(0,16);
const today=()=>local(Date.now()).slice(0,10);
const passId=p=>'GP-'+String(p.plant).padStart(2,'0')+'-'+String(p.id).padStart(5,'0');
const badge=s=>'<span class="badge '+esc(s.toLowerCase())+'">'+esc(s)+'</span>';
const button=(label,act,cls='secondary',value='')=>'<button type="button" class="'+cls+'" data-act="'+act+'" data-v="'+esc(value)+'">'+esc(label)+'</button>';
let session,passes=[],members=[],page='',plant=1,status='',search='',selected=null,loadVersion=0,submitting=false,toastTimer,requestKey;
const plantName=n=>session.plants.find(p=>p.id===Number(n))?.name||'Plant '+n;
const opts=(pairs,val)=>pairs.map(([k,v])=>'<option value="'+esc(k)+'" '+(String(k)===String(val)?'selected':'')+'>'+esc(v)+'</option>').join('');
const plants=val=>opts(session.plants.map(p=>[p.id,p.name]),val);
function notice(t){$('toast').textContent=t;$('toast').className='show';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').className='',3500)}
async function api(path,body){const res=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});const data=await res.json();if(!res.ok)throw Object.assign(new Error(data.error||'Request failed.'),{status:res.status});return data}
function heading(title,intro,action=''){$('title').textContent=title;$('intro').textContent=intro;$('primary').innerHTML=action;$('path').textContent=page||'Account'}
function metrics(items){return '<section id="metrics" aria-label="Summary">'+items.map(([label,n,foot])=>'<div class="metric"><span>'+label+'</span><strong>'+n+'</strong><small>'+foot+'</small></div>').join('')+'</section>'}
function table(headers,rows,empty){return '<div class="scroll"><table><thead><tr>'+headers.map(v=>'<th scope="col">'+v+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.join(''):'<tr><td colspan="'+headers.length+'" class="empty">'+empty+'</td></tr>')+'</tbody></table></div>'}
function plantSelect(){return '<label>Plant<select id="plant-select">'+plants(plant)+'</select></label>'}
function nav(){
 const m=session.member;const pages=m?['Overview','Register',...(m.role==='HOD'?['Approvals']:m.role==='Gate'?['Gate desk']:[])]:[];
 if(session.manager)pages.push('Plant administration');
 if(!pages.includes(page))page=pages.includes('Plant administration')?'Plant administration':pages[0]||'';
 $('navigation').innerHTML=pages.map(k=>button(k,'page','navbtn '+(k===page?'active':''),k)).join('');
 $('org').textContent=m?plantName(m.plant):'Plant operations';
 $('account').innerHTML='<strong>'+esc(m?.name||'Site account')+'</strong><small>'+esc(m?roleName(m)+' · '+m.department:session.manager?'Access manager':'Awaiting assignment')+'</small><small>'+esc(session.email)+'</small><a target="_top" href="/signout-with-chatgpt?return_to=%2F">Sign out</a>';
}
async function refresh(){
 const version=++loadVersion;
 try{const s=await api('session');
 const [p,m]=await Promise.all([s.member?api('passes'):[],s.manager?api('manage/members'):[]]);if(version!==loadVersion)return;
 session=s;passes=p;members=m;nav();render();
 }catch(e){if(version!==loadVersion)return;if($('dialog').open)$('dialog').close();session=null;passes=[];members=[];page='';$('navigation').innerHTML='';$('workspace').innerHTML='';$('account').innerHTML='';
 heading(e.status===401?'Sign in to Gatepass':'Workspace unavailable',e.status===401?'Use the individual account assigned by your plant access manager.':e.message,e.status===401?'<a class="primary" target="_top" href="/signin-with-chatgpt?return_to=%2F">Sign in with ChatGPT</a>':button('Retry','refresh'))}
}
function render(){
 if(!session)return;
 if(page==='Plant administration'){renderAdmin();return}
 if(!session.member){heading('Account awaiting assignment','Ask your plant access manager to assign '+session.email+' to a plant, department and role.');$('workspace').innerHTML=button('Check assignment','refresh');return}
 const m=session.member,isGate=m.role==='Gate',isHead=m.role==='HOD';
 const title=page==='Overview'?(isGate?'Gate overview':isHead?'Department overview':m.coordinator?'My requests':'My gate passes'):page;
 heading(title,plantName(m.plant)+' · '+m.department+' · '+roleName(m),m.role==='Employee'?button('＋ New pass','new','primary'):'');
 const filtered=passes.filter(p=>(page!=='Approvals'||p.status==='Pending')&&(page!=='Gate desk'||['Approved','Out'].includes(p.status))&&(!status||p.status===status)&&(!search||[passId(p),p.name,p.employee_code,p.department,p.history[0]?.actor].join(' ').toLowerCase().includes(search.toLowerCase())));
 const states=page==='Approvals'?['Pending']:page==='Gate desk'?['Approved','Out']:['Pending','Approved','Out','Returned','Rejected','Cancelled','Expired'];
 const rows=filtered.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong><small class="sub">'+esc(p.employee_code)+' · '+esc(p.department)+'</small>'+(p.delegated?'<small class="sub">Submitted by '+esc(p.history[0].actor)+'</small>':'')+'</td><td class="id">'+passId(p)+'</td><td>'+badge(p.status)+'</td><td>'+when(p.due)+(p.status==='Out'&&p.due<Date.now()?'<small class="sub overdue">Overdue</small>':'')+'</td><td>'+button('View','detail','rowlink',p.id)+'</td></tr>');
 const summary=page==='Overview'?metrics([['Currently out',passes.filter(p=>p.status==='Out').length,'Awaiting return'],['Pending approval',passes.filter(p=>p.status==='Pending').length,'Awaiting HOD decision'],['Returned today',passes.filter(p=>p.in_at&&local(p.in_at).slice(0,10)===today()).length,'Back on site']]):'';
 $('workspace').innerHTML=summary+'<section class="panel"><div class="panel-head"><div><h2>'+(page==='Approvals'?'HOD approval queue':page==='Gate desk'?'Gate movements':'Pass register')+'</h2><p>'+esc(isGate?'Passes at '+plantName(m.plant):isHead?'Requests from '+m.department:m.coordinator?'Your passes and requests you submitted for workers':'Your requests and movement history')+'</p></div>'+button('Export CSV','export')+'</div><div class="filters"><input class="search" id="search" type="search" value="'+esc(search)+'" aria-label="Search passes" placeholder="Search employee or pass ID"><select id="status" aria-label="Filter by status">'+opts([['','All statuses'],...states.map(s=>[s,s])],status)+'</select></div>'+table(['Employee','Pass ID','Status','Expected return','Details'],rows,'No passes match this view.')+'<div class="foot"><span>'+filtered.length+' passes</span><span>Plant time (IST)</span></div></section>';
}
function renderAdmin(){
 const users=members.filter(m=>m.plant===plant);const active=users.filter(m=>m.enabled);
 heading('Plant administration','Manage sign-in access and shop-floor workers by plant.',
   button('Add worker','add-worker')+button('＋ Assign user','assign','primary'));
 const rows=users.map(m=>'<tr><td><strong>'+esc(m.name)+'</strong><small class="sub">'+esc(m.employee_code)+'</small></td><td>'+esc(m.department)+'</td><td><span class="role-tag '+m.role.toLowerCase()+'">'+roleName(m)+'</span>'+(m.shop_floor?'<small class="sub">Shop floor</small>':'')+(m.enabled?'':'<small class="sub">Disabled</small>')+'</td><td class="wrap">'+(isWorker(m)?'No login':esc(m.email))+'</td><td>'+button('Manage','edit','rowlink',m.email)+'</td></tr>');
 $('workspace').innerHTML=metrics([['Employees',active.filter(u=>u.role==='Employee').length,'Including shop-floor workers'],['Department HODs',active.filter(u=>u.role==='HOD').length,'Approve requests'],['Gate staff',active.filter(u=>u.role==='Gate').length,'Record exits and returns']])+'<section class="panel"><div class="panel-head"><div><h2>Plant assignments</h2><p>'+esc(plantName(plant))+'</p></div>'+button('Rename plant','rename')+'</div><div class="filters">'+plantSelect()+'</div>'+table(['User','Department','Role','Sign-in email','Access'],rows,'<strong>No users assigned to this plant yet.</strong>Add an employee, their department HOD and a gate user to try the workflow.')+'<div class="foot"><span>'+active.length+' active users</span><span>9 plants</span></div></section><p class="setup-note">Use Assign user for individual logins and grant Site access separately. Use Add worker for employees without logins. Assign the coordinator, worker and HOD to the same department and plant.</p>';
}
function modal(title,body){const d=$('dialog');d.innerHTML='<div class="dialogtop"><h2 id="dialog-title">'+esc(title)+'</h2>'+button('×','close','close')+'</div><div class="dialogbody">'+body+'<p class="error" id="error" role="alert"></p></div>';if(!d.open)d.showModal()}
const input=(label,name,value='',type='text',extra='')=>'<label>'+label+'<input type="'+type+'" name="'+name+'" value="'+esc(value)+'" '+extra+' required></label>';
function form(id,fields,label,extras=''){return '<form id="'+id+'"><div class="formgrid">'+fields+'</div><div class="actions">'+extras+button('Close','close')+'<button class="primary" type="submit">'+label+'</button></div></form>'}
function assign(email='',workerOnly=false){
 const u=members.find(x=>x.email===email)||{};selected=email;
 const worker = workerOnly || Boolean(email && isWorker(u));
 const identity = worker
   ? '<p class="hint">A department coordinator can request passes for this worker. No sign-in email is required.</p>'
   : input('Sign-in email','email',u.email,'email',email?'readonly':'maxlength="250"');
 const departments = [...new Set(members.map(m=>m.department))];
 const fields = identity + input('Full name','name',u.name,'text','maxlength="120"')
   + '<div class="two">'+input('Employee ID','code',u.employee_code,'text','maxlength="40"')
   + '<label>Plant<select name="plant" aria-label="Plant">'+plants(u.plant||plant)+'</select></label></div>'
   + input('Department','department',u.department,'text','list="depts" maxlength="80"')
   + '<datalist id="depts">'+departments.map(d=>'<option value="'+esc(d)+'">').join('')+'</datalist>';
 const role = u.role || 'Employee';
 const permissions = worker ? '' :
   '<label>Role<select name="role" aria-label="Role">'+opts(Object.entries(roleLabel),role)+'</select></label>'
   + '<div id="coordinator-permission" '+(role!=='Employee'?'hidden':'')+'>'
   + '<label class="checkline"><input name="coordinator" type="checkbox" '+(u.coordinator?'checked':'')+'>Department coordinator</label>'
   + '<p class="small-note">Can request passes for shop-floor workers in this plant and department.</p>'
   + '<label class="checkline"><input name="shopFloor" type="checkbox" '+(u.shop_floor?'checked':'')+'>Shop-floor worker</label>'
   + '<p class="small-note">Allows your department coordinator to submit a pass for this employee.</p></div>';
 const title=worker?(email?'Manage worker':'Add worker'):(email?'Manage user':'Assign user');
 const saveLabel=email&&!u.enabled?'Reactivate assignment':worker?'Save worker':'Save assignment';
 modal(title,form(worker?'worker':'assignment',fields+permissions,saveLabel,
   email&&u.enabled?button(worker?'Disable worker':'Disable access','disable','minimal'):''));
}
async function newPass(){
 requestKey=crypto.randomUUID();
 const m=session.member;
 const context='<p class="hint">'+esc(plantName(m.plant))+' · '+esc(m.department)+'</p>';
 const recipient=m.coordinator
   ? '<label>Pass for<select id="recipient" aria-label="Pass for"><option value="self">Myself · '+esc(m.name)+'</option><option value="worker">Shop-floor worker</option></select></label>'
     + '<div id="worker-fields" hidden><label>Employee<select id="worker-code" name="workerCode" aria-label="Employee" disabled required></select></label><p id="worker-hint" class="small-note"></p></div>'
   : '<strong>'+esc(m.name)+' · '+esc(m.employee_code)+'</strong>';
 modal('New gate pass',form('request',context+recipient
   + input('Pass date','date',today(),'date','min="'+today()+'"')
   + input('Expected return (IST)','due',local(Date.now()+3600000),'datetime-local')
   + '<label>Reason for exit<textarea name="reason" rows="3" maxlength="500" required></textarea></label>','Submit to HOD'));
 if(!m.coordinator)return;
 const picker=$('worker-code');
 picker.innerHTML='<option value="">Loading employees…</option>';
 try{
   const workers=await api('workers');
   if(!picker.isConnected)return;
   picker.innerHTML=opts([['','Select an employee'],...workers.map(w=>[w.employee_code,w.name+' · '+w.employee_code])],'');
   $('worker-hint').textContent=workers.length?'Submitted by '+m.name+' for the selected employee.':'No eligible shop-floor workers in this department. Ask the access manager to add a worker.';
 }catch(e){
   picker.innerHTML='<option value="">Unable to load employees</option>';
   if(picker.isConnected)$('worker-hint').textContent=e.message;
 }
}
function detail(id){
 const p=passes.find(x=>x.id===Number(id));if(!p)return;selected=p.id;
 const role=session.member.role,field=(k,v)=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>';
 let actions='';
 if(role==='Employee'&&['Pending','Approved'].includes(p.status))actions=button('Cancel pass','cancel');
 if(role==='HOD'&&p.canDecide&&p.status==='Pending')actions=button('Reject','rejection')+button('Approve pass','approve','primary');
 if(role==='Gate'&&p.status==='Approved'&&p.pass_date===today())actions=button('Record exit','exit','primary');
 if(role==='Gate'&&p.status==='Out')actions=button('Record return','return','primary');
 modal(passId(p),'<div class="detailtop"><strong>'+esc(p.name)+'</strong>'+badge(p.status)+'</div><dl class="details">'+field('Employee ID',p.employee_code)+field('Submitted by',p.history[0].actor+(p.delegated?' (coordinator)':''))+field('Plant',plantName(p.plant))+field('Department',p.department)+field('Pass date',p.pass_date)+field('Expected return',when(p.due))+(p.reason?field('Reason for exit',p.reason):'')+field('Actual exit',when(p.out_at))+field('Actual return',when(p.in_at))+(p.in_at?field('Time outside',Math.floor((p.in_at-p.out_at)/60000)+' min'):'')+'</dl><h3>Pass timeline</h3><ol class="timeline">'+p.history.map(e=>'<li>'+esc(e.label)+(e.note?' · '+esc(e.note):'')+'<small>'+esc(e.actor)+' · '+esc(e.onBehalf?'Department coordinator':roleLabel[e.role])+' · '+when(e.time)+'</small></li>').join('')+'</ol><div class="actions">'+actions+'</div>');
}
function exportCsv(){const displayed=[...document.querySelectorAll('[data-act=detail]')].map(b=>passes.find(p=>p.id===Number(b.dataset.v)));
 const rows=[['Pass','Plant','Employee','ID','Submitted by','Request type','Department','Status','Expected return (IST)','Exit (IST)','Return (IST)'],...displayed.map(p=>[passId(p),plantName(p.plant),p.name,p.employee_code,p.history[0].actor,p.delegated?'On behalf':'Self',p.department,p.status,...[p.due,p.out_at,p.in_at].map(t=>t?local(t).replace('T',' '):'')])];
 const cell=v=>{let t=String(v);if(/^[=+@\-\t\r]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"'};
 const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='gate-pass-register.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),500)}
async function save(path,body,after){if(submitting)return;submitting=true;const d=$('dialog');const buttons=[...d.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
 try{const result=await api(path,body);await refresh();if(!session)return;after(result)}
 catch(e){if($('error'))$('error').textContent=e.message;else notice(e.message)}
 finally{submitting=false;buttons.forEach(b=>b.disabled=false)}}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,v=b.dataset.v;
 if(a==='page'){page=v;status='';search='';nav();render()}
 if(a==='refresh')refresh();if(a==='close')$('dialog').close();
 if(a==='add-worker')assign('',true);
 if(a==='assign'||a==='edit')assign(v);if(a==='new')newPass();if(a==='detail')detail(v);if(a==='export')exportCsv();
 if(a==='rename')modal('Rename plant',form('plant',input('Plant name','name',plantName(plant),'text','maxlength="70"'),'Save plant name'));
 if(a==='disable'){
   const user=members.find(m=>m.email===selected);
   const message=isWorker(user)?' will be removed from the active worker list.':' will lose access to this app.';
   modal('Disable assignment','<p>'+esc(user.name)+message+' Their pass history will remain available.</p><div class="actions">'+button('Close','close')+button('Disable','confirm-disable','primary')+'</div>');
 }
 if(a==='confirm-disable')save('manage/disable',{email:selected},()=>$('dialog').close());
 if(a==='rejection')modal('Reject pass',form('reject','<label>Reason for rejection<textarea name="reason" maxlength="250" required></textarea></label>','Reject pass'));
 if(['approve','exit','return','cancel'].includes(a))save('action',{id:selected,action:a},r=>detail(r.id));
});
document.addEventListener('change',e=>{
 if(e.target.name==='role'){
   const show=e.target.value==='Employee';
   $('coordinator-permission').hidden=!show;
   if(!show)$('assignment').elements.coordinator.checked=false;
 }
 if(e.target.id==='recipient'){
   const forWorker=e.target.value==='worker';
   $('worker-fields').hidden=!forWorker;
   $('worker-code').disabled=!forWorker;
 }
 if(e.target.id==='plant-select'){plant=Number(e.target.value);render()}if(e.target.id==='status'){status=e.target.value;render()}});
document.addEventListener('input',e=>{if(e.target.id==='search'){search=e.target.value;render();$('search').focus()}});
document.addEventListener('submit',e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));switch(e.target.id){
 case 'worker':
 case 'assignment': {
   const rosterOnly=e.target.id==='worker';
   if(rosterOnly){data.email=selected;data.role='Employee'}
   const coordinator=data.role==='Employee' && data.coordinator==='on';
   save('manage/member',{...data,rosterOnly,coordinator,shopFloor:data.shopFloor==='on'},()=>{
     $('dialog').close();plant=Number(data.plant);render();notice(rosterOnly?'Worker saved':'User assignment saved');
   });
   break;
 }
 case 'plant':save('manage/plant',{...data,plant},()=>{$('dialog').close();notice('Plant renamed')});break;
 case 'request':save('passes',{...data,key:requestKey,due:Date.parse(data.due+':00+05:30')},r=>detail(r.id));break;
 case 'reject':save('action',{id:selected,action:'reject',reason:data.reason},r=>detail(r.id));break;
}});
$('date').textContent=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date());
refresh();setInterval(()=>{if(!document.hidden&&!$('dialog').open&&document.activeElement?.id!=='search')refresh()},15000);
window.addEventListener('focus',()=>{if(!$('dialog').open)refresh()});
