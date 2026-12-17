const plantSlots = [
  '3/13 SMS DIVISON',
  '4/25 Brightbar_Rolling Mill',
  '3/32 LONG PRODUCTS',
  null, // CH04 merged into CH10
  '3/12 BRIGHT BAR',
  '3/15 ANGLE & FLAT BAR',
  '4/24 SMS',
  '3/17 WIRE PLANT',
  '3/18 WIRE ROD MILL',
  '3/16 NSTP',
  '3/14 FORGING',
  '3/22 MUMBAI OFFICE',
  null, // CH13 merged into CH12
  null, // CH14 merged into CH10
  null, // CH15 merged into CH12
  null, // CH16 merged into CH06
  null, // CH17 merged into CH10
  null, // CH18 merged into CH11
  null  // CH19 merged into CH10
];
export const plantMaster = plantSlots.map((name,index) => ({
  id: index + 1,
  code: 'CH' + String(index + 1).padStart(2,'0'),
  name
})).filter(p=>p.name);

const roleNames=['Employee','HOD','Gate'];
const istDay=stamp=>new Date(stamp+19800000).toISOString().slice(0,10);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
function field(value,max=120){if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail(400,'Complete all fields within the displayed limits.');return value.trim()}
function plantId(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<1)fail(400,'Choose a valid plant.');return n}
const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
function formEmail(value){const email=field(value,250).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Enter a valid sign-in email.');return email}
// Preserve the original account ID on legacy passes. A worker can receive a
// pass before first sign-in, so the roster identity must survive that sign-in.
const personSql = "COALESCE(person_id, uid, 'roster:' || email)";
const supervised = `worker.role='Employee' AND (
  (actor.coordinator=1 AND worker.shop_floor=1 AND worker.email<>actor.email AND worker.plant=actor.plant AND worker.department=actor.department)
  OR (actor.role='HOD' AND worker.route IS NULL AND worker.plant=actor.plant AND worker.department=actor.department)
  OR EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(worker.route,'$.any'),worker.route)) WHERE value=actor.email))`;
function scope(member, uid) {
  if (member.role === 'HOD') {
    return [`((?=0 AND route IS NULL AND plant=? AND department=?) OR
      EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(route,'$.any'),route)) WHERE value=?) OR uid=? OR requested_by=?)`,
      [member.reports||0,member.plant,member.department,member.email,member.person,uid]];
  }
  if (member.role === 'Gate') return ['plant=?', [member.plant]];
  if (member.coordinator) {
    return [
      '(uid=? OR (requested_by=? AND plant=? AND department=?))',
      [member.person, uid, member.plant, member.department]
    ];
  }
  return ['uid=?', [member.person]];
}
const workerKey = /^worker:[a-f0-9-]{36}$/;
function assignmentKey(value) {
  return workerKey.test(value) ? value : formEmail(value);
}
async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
function encodeApprovalRule(addresses,mode='ordered'){
  if(!['ordered','any'].includes(mode))fail(400,'Choose an approval rule.');
  return JSON.stringify(mode==='any'&&addresses.length>1?{any:addresses}:addresses);
}
function approvalProgress(pass, history) {
  const initiator = history[0]?.role==='HOD' ? history[0].email : null;
  const saved=pass.route?JSON.parse(pass.route):null;
  // A requester may be excluded from an OR group, never counted as an ordered approval.
  const addresses=saved?.any ? saved.any.filter(address=>address!==initiator) : saved;
  // A pending pass switched to OR still needs an explicit decision.
  if(saved?.any)return {route:addresses.length?[addresses]:[],completed:0,any:true};
  const route=addresses?.map(address=>[address])??null;
  let completed = 0;
  // Reassignment keeps the completed prefix of the new approval order.
  if (route) {
    for (const event of history) {
      if (event.decision === 'approve' && event.role === 'HOD' && route[completed]?.includes(event.email)) completed++;
    }
  }
  return {route,completed};
}

function authorizationProgress(pass,history){
 const rule=JSON.parse(pass.auth_route||'[]');
 const addresses=rule.any||rule;
 if(!addresses.length)return null;
 const route=rule.any?[addresses]:addresses.map(email=>[email]);
 let completed=0;
 for(const event of history){
   if(event.decision==='approve'&&event.stage==='authorization'&&route[completed]?.includes(event.email))completed++;
 }
 return {route,completed,any:!!rule.any,ready:history.some(e=>e.hodComplete===true)};
}
function displayPass(p,member,uid,heads,active) {
  const {uid:owner,request_key,requested_by,history,route:rawRoute,auth_route:rawAuth,...view}=p;
  view.history=JSON.parse(history);
  view.initiated=requested_by===uid;
  view.delegated=Boolean(view.history[0]?.onBehalf);
  const authorization=authorizationProgress(p,view.history);
  const authStage=!!authorization?.ready;
  const {route,completed,any}=authStage?authorization:approvalProgress(p,view.history);
  if(p.status==='Pending'){
    view.stage=authStage?'authorization':'hod';
    view.requiresAuthorization=!!authorization;
  }
  view.paused=!active.has(p.plant);
  view.canDecide=p.status==='Pending'&&!view.paused && ((authStage||member.role==='HOD') && active.has(member.plant) && owner!==member.person && requested_by!==uid &&
      (!route || !!route[completed]?.includes(member.email)));
  if (p.status==='Pending' && route) {
    view.anyHod=!!any;
    view.steps=route.map((group,index)=>({
      name:group.map(address=>heads.get(address)||(authStage?'Unavailable approver':'Unavailable HOD')).join(' OR '),done:index<completed
    }));
  }
  view.status=p.status==='Approved'&&p.pass_date<istDay(Date.now())?'Expired':p.status;
  if(member.role==='Gate'){
    delete view.reason;
    view.history=view.history.map(({note,email,...entry})=>entry);
  }
  return view;
}
function passFields(body,now){
   const reason=field(body.reason,500),date=field(body.date,10),due=Number(body.due),key=field(body.key,36);
   if(!/^[0-9a-f-]{36}$/i.test(key)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isSafeInteger(due)||due<=now||due>now+366*86400000||date<istDay(now)||date>istDay(due))fail(400,'Choose a current or future pass date and a return time within one year.');
   return {reason,date,due,key};
}

async function superPass(db,body,actor,uid,activePlant){
 const now=Date.now();
 const run=(sql,...args)=>db.prepare(sql).bind(...args);
 const event={actor:actor==='local:cslsuperadmin'?'cslsuperadmin':actor.slice(6).split('@')[0],role:'Superadmin',email:actor,time:now};
 if(body.action==='create'){
   const {reason,date,due,key}=passFields(body,now);
   const plant=activePlant(body.plant),code=field(body.code,40);
   const target=await run(`SELECT COALESCE(person_id,uid,'roster:' || email) AS person,name,department
     FROM hrms_members WHERE enabled=1 AND COALESCE(hr_active,1)=1 AND plant=? AND employee_code=?`,plant,code).first();
   if(!target)fail(409,'Select an active employee at this plant.');
   event.onBehalf=true;
   event.label='Submitted on behalf of employee';
   const inserted=await run(`INSERT INTO passes(request_key,uid,name,employee_code,plant,department,pass_date,due,reason,status,updated,history,requested_by)
     VALUES(?,?,?,?,?,?,?,?,?,'Pending',?,?,?) ON CONFLICT(request_key) DO NOTHING`,
     key,target.person,target.name,code,plant,target.department,date,due,reason,now,JSON.stringify([event]),uid).run();
   const saved=await run("SELECT id FROM passes WHERE requested_by=? AND request_key=? AND uid=? AND status<>'Deleted'",uid,key,target.person).first();
   if(!saved)fail(409,'Reopen the request and try again.');
   if(inserted.meta.changes)await recordSecurity(db,actor,'pass.create',String(saved.id),{plant,code});
   return json(saved);
 }
 const id=body.id;
 if(!Number.isSafeInteger(id)||id<1)fail(400,'Choose a valid pass.');
 const pass=await run("SELECT * FROM routed_passes WHERE id=?",id).first();
 if(!pass||pass.status!==body.status)fail(409,'This pass changed. Refresh the register.');
 const action=body.action;
 let next,stamp='';
 if(action==='restore'&&pass.status==='Deleted'){
   const removed=JSON.parse(pass.history).at(-1);
   next=removed?.previousStatus;
   if(!['Pending','Approved','Out','Returned','Cancelled','Rejected','Expired'].includes(next))
     fail(409,'The previous status is unavailable. Review this record with IT.');
   if(next==='Out'&&await run("SELECT id FROM passes WHERE uid=? AND status='Out'",pass.uid).first())
     fail(409,'This employee already has an open exit. Record the return before restoring this pass.');
   if(next==='Approved'&&pass.pass_date<istDay(now))next='Expired';
   event.label='Pass restored as '+next;
   event.note=field(body.reason,250);
 }else if(action==='authorize'&&pass.status==='Pending'){
   if(actor!=='local:cslsuperadmin')fail(403,'Only cslsuperadmin can override authorization.');
   activePlant(pass.plant);
   if(pass.pass_date<istDay(now)||!authorizationProgress(pass,JSON.parse(pass.history))?.ready)
     fail(409,'A current pass with completed HOD approval is required.');
   next='Approved';
   event.stage='authorization';
   event.decision='approve';
   event.label='Superadmin authorized on behalf of all remaining approvers';
   event.note=field(body.reason,250);
 }else if(action==='approve'&&pass.status==='Pending'){
   activePlant(pass.plant);
   if(pass.pass_date<istDay(now))fail(409,'The pass date has passed.');
   const auth=authorizationProgress(pass,JSON.parse(pass.history));
   if(auth?.ready)fail(409,'Use the separate authorization action for this stage.');
   next=auth?'Pending':'Approved';
   event.hodComplete=true;
   event.stage='hod';
   event.decision='approve';
   event.label='Superadmin approved on behalf of all remaining HODs';
   event.note=field(body.reason,250);
 }else if(action==='exit'&&pass.status==='Approved'){
   activePlant(pass.plant);
   if(pass.pass_date!==istDay(now))fail(409,'Exit can only be recorded on the pass date.');
   next='Out';stamp=',out_at=?';event.label='Exit recorded';
 }else if(action==='return'&&pass.status==='Out'){
   next='Returned';stamp=',in_at=?';event.label='Return recorded';
 }else if(action==='delete'&&pass.status!=='Deleted'){
   next='Deleted';event.previousStatus=pass.status;
   event.label='Pass deleted';event.note=field(body.reason,250);
 }else fail(409,'This action is unavailable for the current pass status.');
 const changed=await run("UPDATE passes SET status=?,updated=?,history=json_insert(history,'$[#]',json(?))"+stamp+
   ' WHERE id=? AND status=? AND history=?',next,now,JSON.stringify(event),...(stamp?[now]:[]),id,pass.status,pass.history).run();
 if(!changed.meta.changes)fail(409,'This pass changed. Refresh the register.');
 await recordSecurity(db,actor,'pass.'+action,String(id),{before:pass.status,after:next,plant:pass.plant});
 return json({id});
}

async function api(req,env,url,parsed){
 const db=env.DB;
 // The Node gateway passes a verified identity directly. Hosted Sites uses the
 // platform's authenticated user and an explicitly configured named owner.
 const principal=env.principal;
 const accountEmail=env.localAuth?principal?.email:req.headers.get('oai-authenticated-user-email')?.toLowerCase();
 const identity=env.localAuth?(principal?'local:'+principal.email:null):req.headers.get('oai-authenticated-user-id');
 if(!identity||!accountEmail)fail(401,'Sign in with your individual account.');
 const owner=env.localAuth?principal.mode==='admin':accountEmail===env.ACCESS_MANAGER_EMAIL?.toLowerCase();
 const run=(sql,...args)=>db.prepare(sql).bind(...args);
 const path=url.pathname, get=req.method==='GET';
 if(!get && (req.method!=='POST'||req.headers.get('origin')!==url.origin||!req.headers.get('content-type')?.startsWith('application/json')))fail(403,'This request must come from the gate pass app.');
 const body=get?{}:parsed??await req.json().catch(()=>fail(400,'Invalid request.'));
 if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Invalid request.');
 const mode=req.headers.get('X-Gate-Mode')||'staff';
 if(!['staff','admin'].includes(mode))fail(403,'Unknown access mode.');
 const managing=mode==='admin';
 if((managing||path.startsWith('/api/manage/'))&&!owner)fail(403,'This area is restricted to the Site owner.');
 if(env.localAuth&&mode!==principal.mode)fail(403,'Use your signed-in workspace.');
 if(path==='/api/login'&&get)return json({email:accountEmail,owner,local:false});
 if(path.startsWith('/api/manage/')&&!managing)fail(403,'Administrator sign-in required.');
 if(!get&&!parsed&&auditedActions.has(path)){
   return db.transaction(async tx=>{
     const type=path.slice('/api/manage/'.length);
     const before=await accessSnapshot(tx,type,body);
     const response=await api(req,{...env,DB:tx},url,body);
     const data=type==='plant'&&body.create?{...body,plant:(await response.clone().json()).plant}:body;
     const after=await accessSnapshot(tx,type,data);
     await recordSecurity(tx,accountEmail,type,after.target,{before:before.row,after:after.row});
     return response;
   });
 }
 if(!get&&!parsed&&path==='/api/export'&&db.transaction)
   return db.transaction(tx=>api(req,{...env,DB:tx},url,body));
 let member=null;
 const gatePlant=env.localAuth&&principal?.gatePlant;
 if(gatePlant){
   if(!(get&&['/api/session','/api/passes'].includes(path))&&
     !(!get&&path==='/api/action'&&['exit','return'].includes(body.action)))fail(403,'Gate access only.');
   member={role:'Gate',sharedGate:true,plant:gatePlant,name:accountEmail,employee_code:accountEmail,
     email:accountEmail,person:identity,department:'Security'};
 }else if(mode==='staff'){
   if(path==='/api/session')await run("UPDATE members SET person_id=COALESCE(person_id,'roster:' || email),uid=? WHERE email=? AND uid IS NULL AND enabled=1 AND email LIKE '%@%'",identity,accountEmail).run();
   member=await run(`SELECT email,name,employee_code,plant,department,CASE WHEN reports=1 THEN 'HOD' ELSE role END AS role,reports,coordinator,register_access,
     ${personSql} AS person FROM hrms_members WHERE uid=? AND enabled=1`,identity).first();
 }
 const uid=identity;
 const email=accountEmail;
 const plantRows=(await db.prepare('SELECT plant AS id,name,enabled FROM plant_names ORDER BY plant').all()).results;
 const catalog=new Map(plantMaster.map(p=>[p.id,{...p,enabled:1}]));
 for(const row of plantRows) catalog.set(row.id,{...row,code:'CH'+String(row.id).padStart(2,'0')});
 const plants=[...catalog.values()].filter(p=>!gatePlant||p.id===gatePlant).map(p=>{
   const prefix=p.name.match(/^(\d+\/\d+)\s+/);
   return prefix?{...p,name:p.name.slice(prefix[0].length),branchKey:prefix[1]}:p;
 });
 const active=new Set(plants.filter(p=>p.enabled).map(p=>p.id));
 if(gatePlant&&!active.has(gatePlant))fail(403,'Gate access is disabled.');
 if(member){
   const access=JSON.parse(member.register_access||'null');
   delete member.register_access;
   member.hr=!!access?.hr;
   member.readPlants=active.has(member.plant)&&(member.role==='HOD'||(member.hr&&member.role==='Employee'))
     ?(access?.plants||[]).filter(id=>active.has(id)):[];
 }
 function activePlant(value) {
   const id=plantId(value);
   if(!active.has(id))fail(409,'Choose an active plant.');
   return id;
 }
 async function headsByEmail(hodsOnly=false) {
   const rows=await db.prepare("SELECT email,name,plant FROM hrms_members WHERE enabled=1 AND COALESCE(hr_active,1)=1 AND email LIKE '%@%'"+(hodsOnly?" AND (role='HOD' OR reports=1)":"")).all();
   return new Map(rows.results.filter(h=>active.has(h.plant)).map(h=>[h.email,h.name]));
 }
 async function validateRoute(list) {
   if (!Array.isArray(list))fail(400,'Choose HODs in approval order.');
   const entries=list.map(formEmail);
   if(new Set(entries).size!==entries.length)fail(400,'Select each HOD only once.');
   const heads=await headsByEmail(true);
   if(entries.some(address=>!heads.has(address)))fail(409,'Select an active HOD from an enabled plant.');
   return entries;
 }
 async function saveRule(key,rule,own=null,hod=false){
   if(rule===undefined)return;
   const previous=await run('SELECT rule_json FROM authorization_rules WHERE enabled=1 AND scope_key=?',key).first();
   let encoded=null;
   if(rule!==null){
     if(!Array.isArray(rule.addresses)||rule.addresses.length>50)fail(400,'Invalid approval list.');
     const addresses=rule.addresses.map(formEmail);
     if(!addresses.length&&rule.mode!=='off')fail(400,'Choose at least one approver.');
     if(rule.mode==='off'&&addresses.length)fail(400,'Clear approvers before disabling the stage.');
     if(new Set(addresses).size!==addresses.length||addresses.includes(own))fail(400,'Avoid duplicate approvers and self-approval.');
     const allowed=await headsByEmail(hod);
     if(addresses.some(email=>!allowed.has(email)))fail(409,'Select an active approver with login access.');
     encoded=addresses.length?encodeApprovalRule(addresses,rule.mode):'[]';
   }
   if((previous?.rule_json??null)===encoded)return;
   if(encoded===null)await run('UPDATE authorization_rules SET enabled=0 WHERE scope_key=?',key).run();
   else await run('INSERT INTO authorization_rules(scope_key,rule_json) VALUES(?,?) ON CONFLICT(scope_key) DO UPDATE SET rule_json=excluded.rule_json,enabled=1',key,encoded).run();
   await recordSecurity(db,accountEmail,hod?'fallback.hod':'authorization.rule',key,{before:previous?.rule_json??null,after:encoded});
 }
 const superadmin=!!env.localAuth&&managing&&principal?.superadmin===true;
 const rootAdmin=superadmin&&accountEmail==='local:cslsuperadmin';
 if(path==='/api/manage/deleted'&&get){
   if(!superadmin)fail(403,'Superadmin access required.');
   const rows=await db.prepare("SELECT id,name,employee_code,plant,department,pass_date,updated,history FROM passes WHERE status='Deleted' ORDER BY updated DESC,id DESC").all();
   return json(rows.results.map(({history,...row})=>{
     const last=JSON.parse(history).at(-1);
     return {...row,previous:last?.previousStatus,actor:last?.actor,note:last?.note};
   }));
 }
 if(path==='/api/manage/super-pass'&&!get){
   if(!superadmin)fail(403,'Superadmin access required.');
   return db.transaction(tx=>superPass(tx,body,accountEmail,uid,activePlant));
 }
 if(path==='/api/session'&&get){
   if(rootAdmin){
     const gates=(await db.prepare('SELECT plant FROM gate_accounts WHERE enabled=1').all()).results;
     const enabled=new Set(gates.map(row=>row.plant));
     for(const p of plants)p.gateEnabled=enabled.has(p.id);
   }
   const profile=member?{...member,person:undefined}:null;
   return json({email,manager:managing,superadmin,rootAdmin,correct:managing&&principal?.correct===true,member:profile,plants});
 }
 if(path==='/api/manage/approve')fail(403,'Only the assigned approvers can decide a pass.');
 if(path.startsWith('/api/manage/')){
   if(path==='/api/manage/authorization'){
     if(get)return json((await db.prepare('SELECT scope_key,rule_json FROM authorization_rules WHERE enabled=1').all()).results);
     if(!parsed)return db.transaction(tx=>api(req,{...env,DB:tx},url,body));
     const plant=activePlant(body.plant);
     await saveRule('plant:'+plant,body.authorization);
     await saveRule('fallback:'+plant,body.fallback,null,true);
     return json({ok:true});
   }
   if(path==='/api/manage/correction'&&!get){
     if(!principal?.correct)fail(403,'A designated corrections administrator is required.');
     const {id,field:which,time}=body;
     if(!['out_at','in_at'].includes(which)||!Number.isSafeInteger(time)||time<=0||time>Date.now())fail(400,'Choose a recorded movement and a valid past time.');
     const reason=field(body.reason,250);
     const pass=await run('SELECT status,pass_date,out_at,in_at,history FROM passes WHERE id=?',id).first();
     if(!pass||!['Out','Returned'].includes(pass.status)||!pass[which]||pass[which]===time||
       (which==='out_at'?(istDay(time)!==pass.pass_date||(pass.in_at&&time>pass.in_at)):time<pass.out_at))
       fail(409,'Check the original movement and the order of the times.');
     const log={label:which==='out_at'?'Exit time corrected':'Return time corrected',role:'Admin',actor:'Administrator',
       email:accountEmail,time:Date.now(),previous:pass[which],corrected:time};
     const changed=await run("UPDATE passes SET "+which+"=?,updated=?,history=json_insert(history,'$[#]',json(?)) WHERE id=? AND history=?",
       time,log.time,JSON.stringify(log),id,pass.history).run();
     if(!changed.meta.changes)fail(409,'The pass changed. Refresh before correcting.');
     await recordSecurity(db,accountEmail,'correction.reason',String(id),{reason,field:which,original:pass[which],corrected:time});
     return json({id});
   }
   if(path==='/api/manage/hrms'&&env.hrms){
     return json(await env.hrms.request(get?{action:'status'}:body,accountEmail));
   }
   if(path==='/api/manage/import'&&!get){
     const plant=activePlant(body.plant);
     return await importStaff({db,run,body,location:catalog.get(plant),admin:accountEmail});
   }
   if(path==='/api/manage/import'&&get){
     const plant=plantId(url.searchParams.get('plant'));
     const recent=(await run('SELECT records,logins,imported_at FROM staff_imports WHERE plant=? ORDER BY imported_at DESC LIMIT 3',plant).all()).results;
     return json({recent,progress:importProgress.get(plant)||null});
   }
   if(path==='/api/manage/members'&&get)return json((await db.prepare("SELECT email,name,employee_code,plant,department,role,enabled,coordinator,shop_floor,approvers,designation,joining_date,enroll_no,grade,hr_active,hr_manager,reports,register_access,CASE WHEN password_hash IS NOT NULL AND password_hash NOT LIKE 'activate:%' THEN 1 ELSE 0 END AS has_password,CASE WHEN password_hash LIKE 'activate:%' THEN 1 ELSE 0 END AS reset_pending,CASE WHEN EXISTS (SELECT 1 FROM admin_access g WHERE g.enabled=1 AND g.owner_id='grant:' || hrms_members.email) THEN 1 ELSE 0 END AS super_grant FROM hrms_members ORDER BY plant,name").all()).results);
   if(path==='/api/manage/passes'&&get){
     await expirePasses(db);
     const rows=await db.prepare("SELECT * FROM routed_passes WHERE status<>'Deleted' ORDER BY updated DESC,id DESC").all();
     const heads=await headsByEmail();
     return json(rows.results.map(row=>displayPass(row,{role:'Admin'},identity,heads,active)));
   }
   if(path==='/api/manage/departments'&&get){
     const rows=await db.prepare(`SELECT plant,name,hod_email,approvers FROM departments ORDER BY plant,name`).all();
     return json(rows.results);
   }
   if(path==='/api/manage/department'&&!get){
     const plant=activePlant(body.plant),name=field(body.name,80).replace(/\s+/g,' ');
     await saveRule('department:'+plant+':'+name.toLowerCase(),body.authorization);
     const route=await validateRoute(body.approvers ?? (body.hod?[body.hod]:[]));
     await run(`INSERT INTO departments(plant,name,hod_email,approvers) VALUES(?,?,?,?)
       ON CONFLICT(plant,name) DO UPDATE SET hod_email=excluded.hod_email,approvers=excluded.approvers`,
       plant,name,route[0]||null,encodeApprovalRule(route,body.approvalMode)).run();
     return json({ok:true});
   }
   if(path==='/api/manage/plant'&&!get){
     const name=field(body.name,70);
     if(body.create===true){
       const result=await run(`INSERT INTO plant_names(plant,name)
         SELECT MAX(COALESCE(MAX(plant),0),?)+1,? FROM plant_names
         HAVING COUNT(CASE WHEN name=? COLLATE NOCASE THEN 1 END)=0 RETURNING plant`,
         plantSlots.length,name,name).first();
       if(!result)fail(409,'This plant already exists. Re-enable it if required.');
       await run('INSERT INTO gate_accounts(plant) VALUES(?)',result.plant).run();
       return json(result);
     }
     const plant=plantId(body.plant);
     if(!catalog.has(plant))fail(400,'Unknown plant.');
     if(plants.some(p=>p.id!==plant&&p.name.toLowerCase()===name.toLowerCase()))fail(409,'This plant name is already in use.');
     const branchKey=plants.find(p=>p.id===plant).branchKey;
     await run('INSERT INTO plant_names(plant,name) VALUES(?,?) ON CONFLICT(plant) DO UPDATE SET name=excluded.name',plant,branchKey?branchKey+' '+name:name).run();
     return json({ok:true});
   }
   if(path==='/api/manage/plant-status'&&!get){
     const plant=plantId(body.plant);
     if(!catalog.has(plant)||typeof body.enabled!=='boolean')fail(400,'Invalid plant selection.');
     await run('INSERT INTO plant_names(plant,name,enabled) VALUES(?,?,?) ON CONFLICT(plant) DO UPDATE SET enabled=excluded.enabled',
       plant,catalog.get(plant).name,Number(body.enabled)).run();
     if(!body.enabled)env.localAuth?.forgetSessions('admin_ch'+String(plant).padStart(2,'0'));
     return json({ok:true});
   }
   if(path==='/api/manage/member'&&!get){
     const hr=body.role==='HR';
     const role=hr?'Employee':body.role;
     if (!roleNames.includes(role)) fail(400,'Choose an operational role.');
     const rosterOnly = body.rosterOnly === true;
     if (rosterOnly && (role !== 'Employee' || body.coordinator)) fail(400,'A shop-floor worker requires an employee record.');
     const code=field(body.code,40).toUpperCase();
     const editing=Boolean(body.currentEmail);
     if(!rosterOnly&&!editing&&!/^[A-Z0-9_-]+$/.test(code))fail(400,'Use letters, digits, underscores or hyphens in the employee ID.');
     const account=editing?assignmentKey(body.currentEmail):rosterOnly?'worker:'+crypto.randomUUID():code.toLowerCase()+'@chandansteel.net';
     const existing=await run('SELECT employee_code,designation,joining_date,enroll_no,grade,hr_active,reports,register_access FROM hrms_members WHERE email=?',account).first();
     const canRead=!rosterOnly&&(hr||role==='HOD'||(role==='Employee'&&existing?.reports));
     const requested=body.readPlants??(canRead?JSON.parse(existing?.register_access||'null')?.plants||[]:[]);
     if(!Array.isArray(requested)||(!canRead&&requested.length)||hr&&rosterOnly)fail(400,'Select an HR or HOD login for register access.');
     const ids=[...new Set(requested.map(activePlant))];
     const registerAccess=hr||ids.length?JSON.stringify({hr,plants:ids}):null;
     if(existing?.hr_active===0)fail(409,'HRMS marks this employee inactive. Sync an active status before reactivating.');
     if(editing && existing?.hr_active!=null&&existing.employee_code.toUpperCase()!==code)fail(409,'HRMS employee codes cannot be changed.');
     if(editing && rosterOnly!==workerKey.test(account))fail(400,'Cannot change the login type.');
     if(editing && (!existing || (!rosterOnly && existing.employee_code!==code)))fail(409,'Employee ID is linked to the original login. Reopen the user record.');
     if(!editing && existing)fail(409,'This employee already exists. Manage their existing assignment.');
     const profileValue=key=>body[key]===undefined?(existing?.[key]||''):typeof body[key]==='string'?body[key].trim():fail(400,'Invalid staff profile.');
     const profile={designation:profileValue('designation'),enroll_no:profileValue('enroll_no'),
       grade:profileValue('grade'),joining_date:joiningDate(profileValue('joining_date'))};
     const issues=profileErrors(profile);
     if(issues.length)fail(400,issues.join(' '));
     if(body.password!==undefined)fail(400,'Use individual activation instead of setting a password.');
     await saveRule('employee:'+account,body.authorization,account);
     const approvalList=role!=='Gate'?await validateRoute(body.approvers||[]):[];
     if(approvalList.includes(account))fail(400,'An employee cannot approve their own request.');
     const override=approvalList.length?encodeApprovalRule(approvalList,body.approvalMode):null;
     if (rosterOnly && !workerKey.test(account)) fail(400,'Invalid worker record.');
     const coordinator = role === 'Employee' && body.coordinator === true ? 1 : 0;
     const shopFloor = role === 'Employee' && (rosterOnly || body.shopFloor === true) ? 1 : 0;
     const changed=await run(`INSERT INTO members(email,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor,approvers,password_hash,designation,joining_date,enroll_no,grade,register_access)
       VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(email) DO UPDATE SET name=excluded.name,employee_code=excluded.employee_code,
       plant=excluded.plant,department=excluded.department,role=excluded.role,enabled=1,coordinator=excluded.coordinator,shop_floor=excluded.shop_floor,approvers=excluded.approvers,
       designation=excluded.designation,joining_date=excluded.joining_date,enroll_no=excluded.enroll_no,grade=excluded.grade,register_access=excluded.register_access,
       password_hash=COALESCE(excluded.password_hash,members.password_hash) WHERE ?=1
       AND NOT EXISTS (SELECT 1 FROM hrms_links WHERE email=excluded.email AND active=0)`,
       account,field(body.name),code,activePlant(body.plant),
       field(body.department,80).replace(/\s+/g,' '),role,coordinator,'person:'+crypto.randomUUID(),shopFloor,override,null,profile.designation,profile.joining_date,profile.enroll_no,profile.grade,registerAccess,Number(editing)).run();
     if(!changed.meta.changes)fail(409,'The assignment changed. Refresh before saving.');
     env.localAuth?.forgetSessions(account);
     return json({ok:true});
   }
   if(path==='/api/manage/reset-password'&&!get){
     if(!env.localAuth?.starterEnabled)fail(403,'No default password is configured.');
     const account=formEmail(body.email);
     const code=field(body.code,40);
     const result=await run(`UPDATE members SET password_hash=NULL WHERE email=? AND employee_code=? AND enabled=1
       AND NOT EXISTS (SELECT 1 FROM hrms_links WHERE email=? AND active=0)`,account,code,account).run();
     if(result.meta.changes!==1)fail(409,'The staff login is inactive or has changed. Refresh and try again.');
     env.localAuth.forgetSessions(account);
     return json({ok:true});
   }
   if(path==='/api/manage/activation'&&!get){
     if(!env.localAuth)fail(403,'Individual activation is unavailable.');
     const account=formEmail(body.email);
     const code=crypto.randomUUID().replaceAll('-','');
     const expires=Date.now()+15*60*1000;
     const verifier='activate:'+expires+':'+await digest(code);
     const result=await run(`UPDATE members SET password_hash=? WHERE email=? AND enabled=1
       AND NOT EXISTS (SELECT 1 FROM hrms_links WHERE email=? AND active=0)`,verifier,account,account).run();
     if(!result.meta.changes)fail(409,'Enable the assigned staff account before issuing a code.');
     env.localAuth.forgetSessions(account);
     return json({code,expires});
   }
   if(path==='/api/manage/disable'&&!get){
     const account=assignmentKey(body.email);
     await run('UPDATE members SET enabled=0,password_hash=NULL WHERE email=?',account).run();
     await run('UPDATE admin_access SET enabled=0 WHERE owner_id=?','grant:'+account).run();
     env.localAuth?.forgetSessions('grant:'+account);
     env.localAuth?.forgetSessions(account);
     return json({ok:true});
   }
   fail(404,'Unknown management action.');
 }
 if(managing&&path==='/api/export'&&!get){
   await expirePasses(db);
   const rows=(await db.prepare("SELECT * FROM routed_passes WHERE status<>'Deleted' ORDER BY updated DESC,id DESC").all()).results;
   const heads=await headsByEmail();
   return exportRows(db,accountEmail,body,plants,rows.map(row=>displayPass(row,{role:'Admin'},identity,heads,active)),true);
 }
 if(!member)fail(403,'Ask the access manager to assign your email to a plant and role.');
 if (path === '/api/workers' && get) {
   if (member.role==='HOD') {
     activePlant(member.plant);
     const workers=await run(`SELECT worker.name,worker.employee_code,worker.plant,worker.department
       FROM hrms_members actor JOIN staff_routes worker ON ${supervised}
       WHERE actor.uid=? AND actor.enabled=1 AND (actor.role='HOD' OR actor.reports=1)
       ORDER BY worker.name,worker.employee_code`,uid).all();
     return json(workers.results.filter(w=>active.has(w.plant)));
   }
   if ((member.role !== 'Employee' || !member.coordinator)) fail(403,'Coordinator access required.');
   const workers = await run(`SELECT employee_code,name FROM members
     WHERE enabled=1 AND role='Employee' AND shop_floor=1 AND plant=? AND department=? AND email<>?
     ORDER BY name,employee_code`,member.plant,member.department,member.email).all();
   return json(workers.results);
 }
 const [where,args]=scope(member,uid),now=Date.now();
 if((path==='/api/passes'&&get)||(path==='/api/export'&&!get)){
   await expirePasses(db);
   const heads=await headsByEmail();
   const source="(SELECT * FROM routed_passes WHERE status<>'Deleted') AS visible_passes";
   // Extra visibility belongs only to the register. Action handlers keep the original scope.
   const extra=member.readPlants;
   const query=extra.length?'SELECT *,CASE WHEN '+where+' THEN 0 ELSE 1 END AS extra_read FROM '+source+
     ' WHERE ('+where+') OR plant IN ('+extra.map(()=>'?').join(',')+')':'SELECT * FROM '+source+' WHERE '+where;
   const rows=await run(query+' ORDER BY updated DESC,id DESC',...(extra.length?[...args,...args,...extra]:args)).all();
   // Authorization grants only the current decision, never a plant-wide register.
   const candidates=gatePlant?{results:[]}:await run("SELECT * FROM routed_passes WHERE status='Pending' AND auth_route IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(auth_route,'$.any'),auth_route)) WHERE value=?)",member.email).all();
   const combined=new Map(rows.results.map(row=>[row.id,row]));
   for(const pass of candidates.results){
     const phase=authorizationProgress(pass,JSON.parse(pass.history));
     if(phase?.ready&&phase.route[phase.completed]?.includes(member.email)&&active.has(member.plant)&&active.has(pass.plant)
       &&pass.uid!==member.person&&pass.requested_by!==uid){
       combined.set(pass.id,{...pass,authorizationOnly:!combined.has(pass.id)||!!combined.get(pass.id).extra_read});
     }
   }
   const visible=[...combined.values()].sort((a,b)=>b.updated-a.updated||b.id-a.id).map(({extra_read,...row})=>{
     const view=displayPass(row,member,uid,heads,active);
     if(extra_read){
       view.readOnly=true;
       view.canDecide=false;
       delete view.reason;
       view.history=view.history.map(({note,email,...event})=>event);
     }
     return view;
   });
   return get?json(visible):exportRows(db,accountEmail,body,plants,visible,false);
 }
 const audit=(label,note)=>({label,actor:member.name,role:member.role,email,time:now,...(note?{note}:{})});
 if(path==='/api/passes'&&!get){
   const head=member.role==='HOD';
   if(member.role!=='Employee'&&!head)fail(403,'This account cannot initiate a pass.');
   activePlant(member.plant);
   const {reason,date,due,key}=passFields(body,now);
   const delegated = body.workerCode !== undefined;
   if (delegated && !member.coordinator && !head) fail(403,'Only coordinators can request passes for a worker.');
   const code = delegated ? field(body.workerCode,40) : member.employee_code;
   const request = audit(delegated ? 'Submitted on behalf of employee' : 'Requested');
   if (delegated) request.onBehalf = true;
   // Resolve both the requester and worker again inside the write, including
   // the department boundary and any permission changes since form load.
   const targetPlant=head&&delegated?activePlant(body.workerPlant):member.plant;
   const target = !delegated ? 'worker.email=actor.email' : head ? supervised :
     "actor.coordinator=1 AND worker.role='Employee' AND worker.shop_floor=1 AND worker.email<>actor.email AND worker.plant=actor.plant AND worker.department=actor.department";
   if(head&&delegated){
     const targetRow=await run('SELECT route FROM staff_routes WHERE plant=? AND employee_code=?',targetPlant,code).first();
     const rule=JSON.parse(targetRow?.route||'null');
     if((Array.isArray(rule)&&rule.includes(email))||(rule?.any&&rule.any.every(a=>a===email)))
       fail(409,'An assigned approver cannot submit a request that requires their own decision.');
   }
   await run(`INSERT INTO passes(request_key,uid,name,employee_code,plant,department,pass_date,due,
       reason,status,updated,history,requested_by)
     SELECT ?,COALESCE(worker.person_id,worker.uid,'roster:' || worker.email),
       worker.name,worker.employee_code,worker.plant,worker.department,?,?,?,'Pending',?,?,actor.uid
     FROM hrms_members actor JOIN staff_routes worker ON ${target}
     WHERE actor.uid=? AND actor.enabled=1 AND (CASE WHEN actor.reports=1 THEN 'HOD' ELSE actor.role END)=? AND actor.plant=? AND actor.department=?
       AND worker.employee_code=? AND worker.plant=?
     ON CONFLICT(request_key) DO NOTHING`,
     key,date,due,reason,now,JSON.stringify([request]),uid,member.role,member.plant,member.department,code,targetPlant).run();
   const saved=await run('SELECT id FROM passes WHERE requested_by=? AND request_key=? AND employee_code=? AND plant=?',uid,key,code,targetPlant).first();
   if(!saved) fail(409,'The employee or assignment has changed. Reopen the form and select an active worker in your department.');
   return json(saved);
 }
 if(path==='/api/action'&&!get){
   const actions={approve:['HOD','Pending','Approved','Approved by HOD'],reject:['HOD','Pending','Rejected','Rejected by HOD'],exit:['Gate','Approved','Out','Exit recorded'],return:['Gate','Out','Returned','Return recorded'],cancel:['Employee','Pending','Cancelled','Pass cancelled']};
   const a=Object.hasOwn(actions,body.action)?actions[body.action]:null;const headCancel=member.role==='HOD'&&body.action==='cancel';
   const authorizationDecision=body.stage==='authorization'&&['approve','reject'].includes(body.action);
   if(!a||(!authorizationDecision&&!headCancel&&member.role!==a[0]))fail(403,'This action is unavailable for your login.');
   const id=Number(body.id);let extra='',params=[];
   const event=audit(a[3]);
   let nextStatus=a[2];
   let constraint=where;
   let scopeArgs=args;
   if(headCancel){
     constraint='requested_by=?';
     scopeArgs=[uid];
   }else if(authorizationDecision){
     const pass=await run("SELECT * FROM routed_passes WHERE id=? AND status='Pending'",id).first();
     if(!pass||pass.uid===member.person||pass.requested_by===uid)fail(409,'Cannot authorize this pass.');
     activePlant(member.plant);
     activePlant(pass.plant);
     const phase=authorizationProgress(pass,JSON.parse(pass.history));
     if(!phase?.ready||!phase.route[phase.completed]?.includes(member.email))fail(409,'Authorization is not assigned to you at this step.');
     event.decision=body.action;
     event.stage='authorization';
     event.role='Authorization approver';
     event.label=body.action==='approve'?'Authorization approval '+(phase.completed+1)+' of '+phase.route.length:'Authorization rejected';
     if(body.action==='approve'&&phase.completed+1<phase.route.length)nextStatus='Pending';
     constraint='history=? AND EXISTS (SELECT 1 FROM routed_passes r WHERE r.id=passes.id AND r.auth_route=?)';
     scopeArgs=[pass.history,pass.auth_route];
   }else if(member.role==='HOD'){
     const pass=await run('SELECT * FROM routed_passes WHERE id=? AND status=\'Pending\' AND '+where,id,...args).first();
     if(!pass || pass.uid===member.person || pass.requested_by===uid)fail(409,'This pass is outside your approval scope.');
     activePlant(member.plant);
     activePlant(pass.plant);
     const history=JSON.parse(pass.history);
     const auth=authorizationProgress(pass,history);
     if(auth?.ready)fail(409,'This pass is awaiting authorization.');
     const {route,completed,any}=approvalProgress(pass,history);
      if(route && !route[completed]?.includes(member.email))fail(409,'Another approver is required first.');
     if(body.action==='approve' && route && completed+1<route.length)nextStatus='Pending';
     event.decision=body.action;
     event.stage='hod';
     if(nextStatus==='Approved'){
       event.hodComplete=true;
       if(auth)nextStatus='Pending';
     }
      if(route && body.action==='approve')event.label=any?'Approved by one of the assigned HODs':'HOD approval '+(completed+1)+' of '+route.length;
     constraint='history=? AND EXISTS (SELECT 1 FROM routed_passes r WHERE r.id=passes.id AND r.route IS ? AND COALESCE(r.auth_route,\'\')=?)';
     scopeArgs=[pass.history,pass.route,pass.auth_route||''];
   }
   if(body.action==='exit'){activePlant(member.plant);extra=' AND pass_date=?';params=[istDay(now)]}
   const stamp=body.action==='exit'?',out_at=?':body.action==='return'?',in_at=?':'';
   if(body.action==='reject')event.note=field(body.reason,250);
   const result=await run('UPDATE passes SET status=?,updated=?,history=json_insert(history,\'$[#]\',json(?))'+stamp+' WHERE id=? AND '+constraint+(body.action==='cancel'?" AND status IN ('Pending','Approved')":' AND status=?')+extra,nextStatus,now,JSON.stringify(event),...(stamp?[now]:[]),id,...scopeArgs,...(body.action==='cancel'?[]:[a[1]]),...params).run();
   if(!result.meta.changes)fail(409,'The pass is outside your scope, has changed, or is unavailable for this action. Refresh the register.');
   return json({id});
 }
 fail(404,'Unknown request.');
}
export default {async fetch(req,env){
 const url=new URL(req.url);
 try {
   if(url.pathname.startsWith('/api/'))return await api(req,env,url);
   const name=['/','/login','/admin'].includes(url.pathname)?'index.html':url.pathname.slice(1);
   if(!Object.hasOwn(assets,name))return new Response('Not found',{status:404});
   return new Response(assets[name],{headers:{'content-type':({'index.html':'text/html','app.js':'application/javascript','access.js':'application/javascript','style.css':'text/css'})[name]+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
 }catch(e){const duplicate=String(e.message).includes('UNIQUE constraint');return json({error:e.status?e.message:duplicate?'This employee already has an open exit or a duplicate employee code in this plant.':'The server could not complete the request. Please retry.'},e.status||(duplicate?409:500))}
}};
