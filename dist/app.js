'use strict';
const $ = id => document.getElementById(id);
const KEY = 'chandan.gatepass.demo.v1';
const employees = [
  ['Asha Patel','FG-1042','#dceadb','#32553c'], ['Ravi Desai','FG-1081','#ede6d8','#67563a'],
  ['Meera Shah','FG-1106','#e7e3ed','#574369'], ['Nikhil Joshi','FG-1038','#dfe8ed','#385d6d'],
  ['Priya Nair','FG-1093','#f3e2d9','#82553e'], ['Amit Rao','FG-1074','#dfe8d5','#546340']
];
const roles = ['Employee','Department head','Authorised signatory','Gate staff'];
const actors = {'Employee':employees[0][0],'Department head':'S. Kulkarni','Authorised signatory':'M. Shah','Gate staff':'K. Singh'};
const pages = {
  Overview:['Gate overview','Track employee movement at the Forging Division.','Pass activity','Recent requests and gate movements.','grid'],
  Register:['Pass register','Search pass history and review individual records.','All passes','Requests, approvals and gate events.','book'],
  Approvals:['Approvals','Review requests waiting for a decision.','Approval queue','Open a pass to review its reason and approval history.','stamp'],
  'Gate desk':['Gate desk','Record departures and returns at the main gate.','Gate movements','Approved passes and employees currently outside.','gate']
};
const paths = {grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',book:'<path d="M4 4h15v16H6a2 2 0 0 1-2-2V4Zm0 13h15M8 8h7"/>',stamp:'<path d="M4 17h16v4H4zM7 17v-3c0-2 3-2 3-4 0-2-2-3-2-5a4 4 0 0 1 8 0c0 2-2 3-2 5s3 2 3 4v3"/>',gate:'<path d="M3 21V5l9-2v18m0-16h8v16M8 12v2"/>',out:'<path d="M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',check:'<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/>'};
const icon = k => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+paths[k]+'</svg>';
const escapeHtml = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MIN = 60000;
const istInput = time => new Date(time+330*MIN).toISOString().slice(0,16);
const day = t => istInput(t).slice(0,10);
const format = (t,opts) => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',...opts}).format(t);
const clock = t => format(t,{hour:'2-digit',minute:'2-digit'});
const shortDate = t => format(t,{day:'numeric',month:'short'});
const when = t => shortDate(t)+' · '+clock(t);
const states = ['Pending','Approved','Out','Returned','Rejected','Cancelled','Expired'];
const event = (label,role,time=Date.now()) => ({label,role,who:actors[role],time});
function seed(){
  const now=Date.now();
  return ['Pending','Out','Approved','Returned','Pending','Out'].map((status,i)=>{
    const start=now-(10+i*15)*MIN;
    const person=[1,2,3,0,5,4][i];
    const events=[{...event('Request submitted','Employee',start-10*MIN),who:employees[person][0]}];
    if(status!=='Pending'||i===4) events.push(event('Department head approved','Department head',start-7*MIN));
    if(status!=='Pending') events.push(event('Signatory approved','Authorised signatory',start-4*MIN));
    if(['Returned','Out'].includes(status)) events.push(event('Exit recorded at Main gate','Gate staff',start));
    if(status==='Returned') events.push(event('Return recorded at Main gate','Gate staff',now-5*MIN));
    return {id:'GP-'+(1048-i),person,date:day(status==='Approved'?now:start),due:now+(i===5?-15:30+i*10)*MIN,reason:['Visit the bank','Collect personal documents','Attend a medical appointment','Visit the post office','Family appointment','Personal errand'][i],status,step:i===4?1:0,events,out:['Returned','Out'].includes(status)?start:null,back:status==='Returned'?now-5*MIN:null};
  });
}
function read(){
  const raw=localStorage.getItem(KEY);
  if(raw) return JSON.parse(raw);
  const samples=seed();localStorage.setItem(KEY,JSON.stringify(samples));return samples;
}
function state(p){return p.status==='Approved' && p.date<day(Date.now())?'Expired':p.status}
let page='Overview', role='Gate staff', records=[], selected=null, modalMode='', busy=false, timer, cardFilter='';
let lastFocus=null;
function notify(msg){$('toast').textContent=msg;$('toast').className='show';clearTimeout(timer);timer=setTimeout(()=>$('toast').className='',3500)}
function visible(p){return role!=='Employee'||p.person===0}
function stage(p){return p.step===0?'Department head':'Authorised signatory'}
function badge(p){const s=state(p);return '<span class="badge '+s.toLowerCase()+'">'+s+'</span>'}
function person(p){const [name,id,bg,fg]=employees[p.person];return '<div class="person"><span class="avatar" style="color:'+fg+';background:'+bg+'">'+name.split(' ').map(x=>x[0]).join('')+'</span><div><strong>'+name+'</strong><small>'+id+' · Forging</small></div></div>'}
function setPage(next,filter=''){page=next;cardFilter=filter;$('search').value='';$('status').value='';render()}
function render(){
  records=read();const now=Date.now(), own=records.filter(visible), meta=pages[page];
  $('role').value=role;$('path').textContent=page;$('plant').textContent=format(now,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
  $('navigation').innerHTML=Object.entries(pages).map(([k,v])=>'<button class="navbtn '+(k===page?'active':'')+'" '+(k===page?'aria-current="page"':'')+' data-page="'+k+'">'+icon(v[4])+k+'</button>').join('');
  $('title').textContent=meta[0];$('intro').textContent=meta[1];$('panel-title').textContent=meta[2];$('panel-desc').textContent=role==='Employee'?'Showing passes for Asha Patel · FG-1042.':meta[3];
  const metrics=[['Currently out','Out','out','Awaiting return'],['Pending approval','Pending','clock','Awaiting a decision'],['Returned today','Today','check','Back on site']];
  $('metrics').hidden=page!=='Overview';
  $('metrics').innerHTML=metrics.map(([label,filter,ic,caption])=>'<button class="metric" data-filter="'+filter+'"><span class="metric-icon">'+icon(ic)+'</span><label>'+label+'</label><strong>'+own.filter(p=>filter==='Today' ? p.back && day(p.back)===day(now):state(p)===filter).length+'</strong><small>'+caption+'</small></button>').join('');
  const opts=page==='Approvals'?['Pending']:page==='Gate desk'?['Approved','Out']:states;
  const current=cardFilter||$('status').value;
  $('status').innerHTML='<option value="">All statuses</option>'+opts.map(s=>'<option>'+s+'</option>').join('')+(page==='Register'?'<option value="Today">Returned today</option>':'');
  $('status').value=current;$('status').hidden=page==='Approvals';
  const list=filtered();$('rows').innerHTML=list.map(p=>{
    const due=p.status==='Out' && p.due<now;
    return '<tr><td>'+person(p)+'</td><td class="id">'+p.id+'</td><td>'+badge(p)+(p.status==='Pending'?'<small class="sub">'+stage(p)+'</small>':'')+'</td><td>'+clock(p.due)+'<small class="sub '+(due?'overdue':'')+'">'+(due?'Overdue · ':'')+shortDate(p.due)+'</small></td><td><button class="rowlink" aria-label="View '+p.id+'" data-id="'+p.id+'">View</button></td></tr>';
  }).join('')||'<tr><td colspan="5" class="empty">No passes match this view.</td></tr>';
  $('count').textContent=list.length+(list.length===1?' pass':' passes');
}
function filtered(){
 const query=$('search').value.trim().toLowerCase(), filter=$('status').value;
 return records.filter(visible).filter(p=>(page!=='Approvals'||(state(p)==='Pending'&&(!['Department head','Authorised signatory'].includes(role)||stage(p)===role)))&&(page!=='Gate desk'||['Approved','Out'].includes(state(p)))).filter(p=>!filter||(filter==='Today'?p.back&&day(p.back)===day(Date.now()):state(p)===filter)).filter(p=>[p.id,...employees[p.person].slice(0,2)].join(' ').toLowerCase().includes(query)).sort((a,b)=>b.events.at(-1).time-a.events.at(-1).time);
}
function modal(title,html){
 const el=$('dialog');el.innerHTML='<div class="dialogtop"><h2 id="dialog-title">'+title+'</h2><button class="close" data-close aria-label="Close dialog">×</button></div><div class="dialogbody">'+html+'<p id="error" class="error" role="alert"></p></div>';
 if(!el.open){lastFocus=document.activeElement;el.showModal()}
}
function newPass(){
 role='Employee';render();modalMode='new';selected=null;const now=Date.now();
 modal('New gate pass','<p class="hint">Requesting as Asha Patel · FG-1042 · Forging</p><form id="request"><div class="formgrid"><label>Pass date<input type="date" name="date" required min="'+day(now)+'" value="'+day(now)+'"></label><label>Expected return (IST)<input type="datetime-local" name="due" required value="'+istInput(now+60*MIN)+'"></label><label>Reason for exit<textarea name="reason" placeholder="Enter the reason for leaving the site" rows="3" maxlength="500" required></textarea></label></div><div class="actions"><button type="button" class="secondary" data-close>Cancel</button><button class="primary">Submit request</button></div></form>');
}
function detail(id){
 const p=records.find(p=>p.id===id);if(!p||!visible(p))return;
 selected=id;modalMode='detail';const s=state(p),required=s==='Pending'?stage(p):['Approved','Out'].includes(s)?'Gate staff':null;
 const late=s==='Out'&&p.due<Date.now();
 let controls='';
 if(required && required!==role) controls='<button class="secondary" data-role="'+required+'">Try as '+required.toLowerCase()+'</button>';
 if(required===role){
   if(s==='Pending')controls='<button class="secondary" data-action="reject-form">Reject</button><button class="primary" data-action="approve">Approve pass</button>';
   else controls='<button class="primary" data-action="'+(s==='Out'?'return':'exit')+'">'+(s==='Out'?'Record return':'Record exit')+'</button>';
 }
 if(role==='Employee'&&['Approved','Pending'].includes(s))controls='<button class="minimal" data-action="cancel">Cancel pass</button>'+controls;
 const field=(label,value,wide=false)=>'<div'+(wide?' class="wide"':'')+'><dt>'+label+'</dt><dd>'+value+'</dd></div>';
 modal(p.id,'<div class="detailtop">'+person(p)+badge(p)+'</div><dl class="details">'+field('Pass date',escapeHtml(p.date))+field('Expected return',when(p.due)+(late?' <small class="warn">Overdue</small>':''))+
 (role!=='Gate staff'?field('Reason',escapeHtml(p.reason),true):'')+field('Actual exit',p.out?when(p.out):'—')+field('Actual return',p.back?when(p.back):'—')+(p.back?field('Time outside',Math.floor((p.back-p.out)/MIN)+' min'): '')+'</dl><h3>Pass timeline</h3><ol class="timeline">'+p.events.map(e=>'<li>'+escapeHtml(e.label)+'<small>'+escapeHtml(e.who)+' · '+e.role+' · '+when(e.time)+'</small></li>').join('')+(s==='Expired'?'<li>Expired at the end of the pass date</li>':'')+'</ol>'+
 (s==='Pending'?'<p class="hint">Awaiting '+stage(p).toLowerCase()+' approval.</p>':'')+'<div class="actions">'+controls+'</div>');
}
async function change(fn,after){
 if(busy)return;busy=true;
 try{
  const save=()=>{const latest=read();const result=fn(latest);localStorage.setItem(KEY,JSON.stringify(latest));return result};
  const value=navigator.locks?await navigator.locks.request(KEY,save):save();
  render();after(value);
 }catch(err){const target=$('error');if(target)target.textContent=err.message;else notify(err.message)}
 finally{busy=false}
}
function act(action,reason=''){
 const id=selected;
 change(list=>{
   const p=list.find(x=>x.id===id), now=Date.now();
   if(!p||!visible(p))throw Error('This pass is unavailable.');
   const s=state(p);
   function add(label){p.events.push(event(label,role,now))}
   if(s==='Pending'&&stage(p)===role&&action==='approve'){add(role+' approved');p.step++;if(p.step===2)p.status='Approved'}
   else if(s==='Pending'&&stage(p)===role&&action==='reject'&&reason){p.status='Rejected';add('Rejected · '+reason)}
   else if(s==='Approved'&&role==='Gate staff'&&action==='exit'&&p.date===day(now)){
     if(list.some(x=>x.person===p.person&&state(x)==='Out'))throw Error('This employee is already outside. Record the return on the open pass first.');
     p.out=now;p.status='Out';add('Exit recorded at Main gate');
   }else if(s==='Out'&&role==='Gate staff'&&action==='return'){p.back=now;p.status='Returned';add('Return recorded at Main gate')}
   else if(['Approved','Pending'].includes(s)&&role==='Employee'&&action==='cancel'){p.status='Cancelled';add('Pass cancelled')}
   else throw Error('This action is unavailable for the current pass date, role or status.');
 },()=>{detail(id);notify('Pass updated')});
}
$('dialog').addEventListener('submit',e=>{
 e.preventDefault();const data=new FormData(e.target);
 if(e.target.id==='rejection'){const why=String(data.get('reason')).trim();if(!why){$('error').textContent='Enter a reason.';return}act('reject',why);return}
 const date=String(data.get('date')),due=Date.parse(data.get('due')+':00+05:30'),reason=String(data.get('reason')).trim();
 if(!reason||!Number.isFinite(due)||due<=Date.now()||day(due)<date||date<day(Date.now())){$('error').textContent='Enter a reason and a future return time on or after the pass date.';return}
 change(list=>{const id='GP-'+(1+Math.max(1048,...list.map(p=>Number(p.id.slice(3)))));list.push({id,person:0,date,due,reason,status:'Pending',step:0,out:null,back:null,events:[event('Request submitted','Employee')]});return id},id=>{detail(id);notify('Request submitted')});
});
$('dialog').addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-close')){$('dialog').close();return}
 if(b.dataset.role){role=b.dataset.role;render();detail(selected);return}
 const a=b.dataset.action;
 if(a==='reject-form'){modalMode='reject';modal('Reject '+selected,'<form id="rejection"><label class="reasonlabel">Reason for rejection<input name="reason" maxlength="250" required></label><div class="actions"><button type="button" class="secondary" data-action="back">Back</button><button class="primary">Reject request</button></div></form>')}
 else if(a==='back')detail(selected);else if(a)act(a);
});
$('dialog').addEventListener('close',()=>{modalMode='';selected=null;if(lastFocus?.isConnected)lastFocus.focus();else $('new').focus()});
$('new').onclick=newPass;
$('searchico').innerHTML=icon('search');
$('navigation').onclick=e=>{const b=e.target.closest('[data-page]');if(b)setPage(b.dataset.page)};
$('metrics').onclick=e=>{const b=e.target.closest('[data-filter]');if(b)setPage('Register',b.dataset.filter)};
$('rows').onclick=e=>{const b=e.target.closest('[data-id]');if(b)detail(b.dataset.id)};
$('search').oninput=render;
$('status').onchange=()=>{cardFilter='';render()};
$('role').onchange=e=>{role=e.target.value;setPage(page)};
$('export').onclick=()=>{
 const rows=[['Pass ID','Employee ID','Employee','Department','Status','Pass date','Expected return (IST)','Actual out (IST)','Actual in (IST)'],...filtered().map(p=>[p.id,employees[p.person][1],employees[p.person][0],'Forging',state(p),p.date,...[p.due,p.out,p.back].map(t=>t?istInput(t).replace('T',' '):'')])];
 const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='gate-pass-register.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
function refresh(){render();if(modalMode==='detail')detail(selected)}
window.addEventListener('storage',e=>{if(e.key===KEY)refresh()});
setInterval(refresh,30000);render();
