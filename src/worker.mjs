export const plantMaster = [
  '3/13 SMS DIVISON',
  '4/25 Brightbar_Rolling Mill',
  '3/32 LONG PRODUCTS',
  '3/19 COMMON SERVICE GROUP',
  '3/12 BRIGHT BAR',
  '3/15 ANGLE & FLAT BAR',
  '4/24 SMS',
  '3/17 WIRE PLANT',
  '3/18 WIRE ROD MILL',
  '3/16 NSTP',
  '3/14 FORGING',
  '3/22 MUMBAI OFFICE',
  '2/2 Head Office',
  '2/3 Unnamed',
  '3/11 HEAD OFFICE',
  '4/26 Angle_Flatbar',
  '4/27 Seamless Tubes & Pipes',
  null, // CH18 merged into CH11. Keep CH19 and later codes stable.
  '4/30 Common_Service_Group'
].map((name,index) => ({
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
    if (member.trial) return ['plant=? AND department=?', [member.plant, member.department]];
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
const trialUsers = {
  employee: ['Dinesh Shah','FG-1042','Employee'],
  coordinator: ['Sejal Mehta','FG-1048','Employee'],
  hod: ['Rajesh Patel','FG-1020','HOD'],
  alternate: ['Mira Desai','FG-1021','HOD'],
  gate: ['Kiran Singh','GS-0021','Gate']
};
function trialMember(key) {
  if (!Object.hasOwn(trialUsers,key)) fail(400,'Choose a test account.');
  const [name,employee_code,role]=trialUsers[key];
  return {
    name,employee_code,role,plant:1,department:role==='Gate'?'Security':'Production',
    coordinator:key==='coordinator',email:key+'@example.test',person:'trial:'+key,trial:true
  };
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
  const addresses=(saved?.any??saved)?.filter(address=>address!==initiator);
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

function displayPass(p,member,uid,heads,active) {
  const {uid:owner,request_key,requested_by,history,route:rawRoute,...view}=p;
  view.history=JSON.parse(history);
  view.initiated=requested_by===uid;
  view.delegated=Boolean(view.history[0]?.onBehalf);
  const {route,completed,any}=approvalProgress(p,view.history);
  view.paused=!active.has(p.plant);
  view.canDecide=!view.paused && (member.role==='Admin' ||
    (member.role==='HOD' && active.has(member.plant) && owner!==member.person && requested_by!==uid &&
      (!route || !!route[completed]?.includes(member.email))));
  if (p.status==='Pending' && route) {
    view.anyHod=!!any;
    view.steps=route.map((group,index)=>({
      name:group.map(address=>heads.get(address)||'Unavailable HOD').join(' OR '),done:index<completed
    }));
  }
  view.status=p.status==='Approved'&&p.pass_date<istDay(Date.now())?'Expired':p.status;
  if(member.role==='Gate'){
    delete view.reason;
    view.history=view.history.map(({note,email,...entry})=>entry);
  }
  return view;
}
async function api(req,env,url){
 const db=env.DB;
 const identity=req.headers.get('oai-authenticated-user-id');
 const accountEmail=req.headers.get('oai-authenticated-user-email')?.toLowerCase();
 if(!identity||!accountEmail)fail(401,'Sign in with your individual account.');
 const owner=accountEmail===env.ACCESS_MANAGER_EMAIL?.toLowerCase();
 const run=(sql,...args)=>db.prepare(sql).bind(...args);
 const path=url.pathname, get=req.method==='GET';
 if(!get && (req.method!=='POST'||req.headers.get('origin')!==url.origin||!req.headers.get('content-type')?.startsWith('application/json')))fail(403,'This request must come from the gate pass app.');
 const body=get?{}:await req.json().catch(()=>fail(400,'Invalid request.'));
 const mode=req.headers.get('X-Gate-Mode')||'staff';
 const trial=mode==='trial';
 const managing=mode==='admin';
 if((trial||managing||path.startsWith('/api/manage/'))&&!owner)fail(403,'This area is restricted to the Site owner.');
 if(path==='/api/login' && get){
   const record=owner?await run('SELECT salt FROM admin_access WHERE owner_id=?',identity).first():null;
   return json({email:accountEmail,owner,salt:record?.salt||null,local:Boolean(env.localAuth)});
 }
 if(path==='/api/admin/setup' && !get){
   if(!owner || !managing)fail(403,'Only the Site owner can set up the administrator login.');
   if(!/^[a-f0-9]{64}$/.test(body.proof)||!/^[a-f0-9]{32}$/.test(body.salt))fail(400,'Enter a valid password.');
   const result=await run('INSERT INTO admin_access(owner_id,salt,verifier) VALUES(?,?,?) ON CONFLICT(owner_id) DO NOTHING',identity,body.salt,await digest(body.proof)).run();
   if(!result.meta.changes)fail(409,'Administrator access is already set up. Reload and sign in.');
   return json({ok:true});
 }
 if(managing){
   const proof=req.headers.get('X-Gate-Admin');
   if(!proof || !await run('SELECT 1 AS ok FROM admin_access WHERE owner_id=? AND verifier=?',identity,await digest(proof)).first())fail(403,'Incorrect admin password. Please try again.');
 }
 if(path.startsWith('/api/manage/')&&!managing)fail(403,'Sign in through Admin login first.');
 if(path==='/api/manage/password'&&!get){
   if(!/^[a-f0-9]{64}$/.test(body.proof)||!/^[a-f0-9]{32}$/.test(body.salt))fail(400,'Invalid new password.');
   const result=await run('UPDATE admin_access SET salt=?, verifier=? WHERE owner_id=? AND verifier=?',body.salt,await digest(body.proof),identity,await digest(req.headers.get('X-Gate-Admin'))).run();
   if(!result.meta.changes)fail(403,'Sign in again to change your password.');
   return json({ok:true});
 }
 let member=null;
 if(trial)member=trialMember(req.headers.get('X-Gate-Trial'));
 if(mode==='staff'){
   if(path==='/api/session')await run("UPDATE members SET person_id=COALESCE(person_id,'roster:' || email),uid=? WHERE email=? AND uid IS NULL AND enabled=1 AND email LIKE '%@%'",identity,accountEmail).run();
   member=await run(`SELECT email,name,employee_code,plant,department,CASE WHEN reports=1 THEN 'HOD' ELSE role END AS role,reports,coordinator,register_access,
     ${personSql} AS person FROM hrms_members WHERE uid=? AND enabled=1`,identity).first();
 }
 const uid=trial?member.person:identity;
 const email=trial?member.email:accountEmail;
 const passTable=trial?'trial_passes':'passes';
 const plantRows=(await db.prepare('SELECT plant AS id,name,enabled FROM plant_names ORDER BY plant').all()).results;
 const catalog=new Map(plantMaster.map(p=>[p.id,{...p,enabled:1}]));
 for(const row of plantRows) catalog.set(row.id,{...row,code:'CH'+String(row.id).padStart(2,'0')});
 const plants=[...catalog.values()].map(p=>{
   const prefix=p.name.match(/^(\d+\/\d+)\s+/);
   return prefix?{...p,name:p.name.slice(prefix[0].length),branchKey:prefix[1]}:p;
 });
 const active=new Set(plants.filter(p=>p.enabled||trial).map(p=>p.id));
 if(member){
   const access=JSON.parse(member.register_access||'null');
   delete member.register_access;
   member.hr=!!access?.hr;
   member.readPlants=!trial&&active.has(member.plant)&&(member.role==='HOD'||(member.hr&&member.role==='Employee'))
     ?(access?.plants||[]).filter(id=>active.has(id)):[];
 }
 function activePlant(value) {
   const id=plantId(value);
   if(!active.has(id))fail(409,'Choose an active plant.');
   return id;
 }
 async function headsByEmail() {
   const rows=await db.prepare("SELECT email,name,plant FROM hrms_members WHERE (role='HOD' OR reports=1) AND enabled=1").all();
   return new Map(rows.results.filter(h=>active.has(h.plant)).map(h=>[h.email,h.name]));
 }
 async function validateRoute(list) {
   if (!Array.isArray(list))fail(400,'Choose HODs in approval order.');
   const entries=list.map(formEmail);
   if(new Set(entries).size!==entries.length)fail(400,'Select each HOD only once.');
   const heads=await headsByEmail();
   if(entries.some(address=>!heads.has(address)))fail(409,'Select an active HOD from an enabled plant.');
   return entries;
 }
 if(path==='/api/session'&&get){
   const profile=member?{...member,person:undefined}:null;
   return json({email,manager:managing,trial,member:profile,plants});
 }
 if(path==='/api/manage/approve'&&!get){
   const id=Number(body.id);
   const event={label:'Final approval by administrator',decision:'approve',role:'Admin',actor:accountEmail,email:accountEmail,time:Date.now()};
   const result=await run(`UPDATE passes SET status='Approved',updated=?,history=json_insert(history,'$[#]',json(?))
     WHERE id=? AND status='Pending' AND plant IN (SELECT plant FROM plant_names WHERE enabled=1)`,
     event.time,JSON.stringify(event),id).run();
   if(!result.meta.changes)fail(409,'Only a pending pass at an active plant can be approved.');
   return json({id});
 }
 if(path.startsWith('/api/manage/')){
   if(path==='/api/manage/hrms'&&env.hrms){
     return json(await env.hrms.request(get?{action:'status'}:body,accountEmail));
   }
   if(path==='/api/manage/import'&&!get){
     const plant=activePlant(body.plant);
     return await importStaff({db,run,body,location:catalog.get(plant),admin:accountEmail,auth:env.localAuth});
   }
   if(path==='/api/manage/import'&&get){
     const plant=plantId(url.searchParams.get('plant'));
     const recent=(await run('SELECT records,logins,imported_at FROM staff_imports WHERE plant=? ORDER BY imported_at DESC LIMIT 3',plant).all()).results;
     return json({recent,progress:importProgress.get(plant)||null});
   }
   if(path==='/api/manage/members'&&get)return json((await db.prepare('SELECT email,name,employee_code,plant,department,role,enabled,coordinator,shop_floor,approvers,designation,joining_date,enroll_no,grade,hr_active,hr_manager,reports,register_access,password_hash IS NOT NULL AS has_password FROM hrms_members ORDER BY plant,name').all()).results);
   if(path==='/api/manage/passes'&&get){
     const rows=await db.prepare('SELECT * FROM routed_passes ORDER BY updated DESC,id DESC').all();
     const heads=await headsByEmail();
     return json(rows.results.map(row=>displayPass(row,{role:'Admin'},identity,heads,active)));
   }
   if(path==='/api/manage/departments'&&get){
     const rows=await db.prepare(`SELECT plant,name,hod_email,approvers FROM departments ORDER BY plant,name`).all();
     return json(rows.results);
   }
   if(path==='/api/manage/department'&&!get){
     const plant=activePlant(body.plant),name=field(body.name,80).replace(/\s+/g,' ');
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
         plantMaster.at(-1).id,name,name).first();
       if(!result)fail(409,'This plant already exists. Re-enable it if required.');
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
     const existing=await run('SELECT employee_code,designation,joining_date,enroll_no,grade,hr_active,reports,register_access,password_hash IS NOT NULL AS has_password FROM hrms_members WHERE email=?',account).first();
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
     let passwordHash=null;
     if(env.localAuth && !rosterOnly){
       if(!existing?.has_password || body.password){
         const password=body.password || env.localAuth.defaultPassword;
         if(typeof password!=='string' || (password!==env.localAuth.defaultPassword && (password.trim().length<12 || password.length>128)))
           fail(400,'Use 12 to 128 characters or the temporary password 123456.');
         passwordHash=await env.localAuth.hashPassword(password);
       }
     }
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
       field(body.department,80).replace(/\s+/g,' '),role,coordinator,'person:'+crypto.randomUUID(),shopFloor,override,passwordHash,profile.designation,profile.joining_date,profile.enroll_no,profile.grade,registerAccess,Number(editing)).run();
     if(!changed.meta.changes)fail(409,'The assignment changed. Refresh before saving.');
     if(passwordHash)env.localAuth.forgetSessions(account);
     return json({ok:true});
   }
   if(path==='/api/manage/disable'&&!get){
     const account=assignmentKey(body.email);
     await run('UPDATE members SET enabled=0 WHERE email=?',account).run();
     env.localAuth?.forgetSessions(account);
     return json({ok:true});
   }
   fail(404,'Unknown management action.');
 }
 if(!member)fail(403,'Ask the access manager to assign your email to a plant and role.');
 if (path === '/api/workers' && get) {
   if (member.role==='HOD' && !trial) {
     activePlant(member.plant);
     const workers=await run(`SELECT worker.name,worker.employee_code,worker.plant,worker.department
       FROM hrms_members actor JOIN staff_routes worker ON ${supervised}
       WHERE actor.uid=? AND actor.enabled=1 AND (actor.role='HOD' OR actor.reports=1)
       ORDER BY worker.name,worker.employee_code`,uid).all();
     return json(workers.results.filter(w=>active.has(w.plant)));
   }
   if (!(trial && member.role==='HOD') && (member.role !== 'Employee' || !member.coordinator)) fail(403,'Coordinator access required.');
   if(trial)return json([{employee_code:'FG-1042',name:'Dinesh Shah'},{employee_code:'FG-1090',name:'Asha Nair'}]);
   const workers = await run(`SELECT employee_code,name FROM members
     WHERE enabled=1 AND role='Employee' AND shop_floor=1 AND plant=? AND department=? AND email<>?
     ORDER BY name,employee_code`,member.plant,member.department,member.email).all();
   return json(workers.results);
 }
 const [where,args]=scope(member,uid),now=Date.now();
 if(path==='/api/passes'&&get){
   const heads=await headsByEmail();
   const source=trial?'trial_passes':'routed_passes';
   // Extra visibility belongs only to the register. Action handlers keep the original scope.
   const extra=member.readPlants;
   const query=extra.length?'SELECT *,CASE WHEN '+where+' THEN 0 ELSE 1 END AS extra_read FROM '+source+
     ' WHERE ('+where+') OR plant IN ('+extra.map(()=>'?').join(',')+')':'SELECT * FROM '+source+' WHERE '+where;
   const rows=await run(query+' ORDER BY updated DESC,id DESC',...(extra.length?[...args,...args,...extra]:args)).all();
   return json(rows.results.map(({extra_read,...row})=>{
     const view=displayPass(row,member,uid,heads,active);
     if(extra_read){
       view.readOnly=true;
       view.canDecide=false;
       delete view.reason;
       view.history=view.history.map(({note,email,...event})=>event);
     }
     return view;
   }));
 }
 const audit=(label,note)=>({label,actor:member.name,role:member.role,email,time:now,...(note?{note}:{})});
 if(path==='/api/passes'&&!get){
   const head=member.role==='HOD';
   if(member.role!=='Employee'&&!head)fail(403,'This account cannot initiate a pass.');
   activePlant(member.plant);
   const reason=field(body.reason,500),date=field(body.date,10),due=Number(body.due),key=field(body.key,36);
   if(!/^[0-9a-f-]{36}$/i.test(key)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isSafeInteger(due)||due<=now||due>now+366*86400000||date<istDay(now)||date>istDay(due))fail(400,'Choose a current or future pass date and a return time within one year.');
   const delegated = body.workerCode !== undefined;
   if (delegated && !member.coordinator && !head) fail(403,'Only coordinators can request passes for a worker.');
   const code = delegated ? field(body.workerCode,40) : member.employee_code;
   const request = audit(delegated ? 'Submitted on behalf of employee' : 'Requested');
   if (delegated) request.onBehalf = true;
   if(trial){
     const worker=delegated?{
       'FG-1042':trialMember('employee'),
       'FG-1090':{person:'trial:worker',name:'Asha Nair'}
     }[code]:member;
     if(!worker?.person)fail(400,'Choose a sample worker.');
     await run(`INSERT INTO trial_passes(request_key,uid,name,employee_code,plant,department,pass_date,due,
       reason,status,updated,history,requested_by) VALUES(?,?,?,?,1,'Production',?,?,?,'Pending',?,?,?)
       ON CONFLICT(request_key) DO NOTHING`,key,worker.person,worker.name,code,date,due,reason,now,JSON.stringify([request]),uid).run();
     const saved=await run('SELECT id FROM trial_passes WHERE request_key=? AND requested_by=?',key,uid).first();
     if(!saved)fail(409,'Reopen the request form.');
     return json(saved);
   }
   // Resolve both the requester and worker again inside the write, including
   // the department boundary and any permission changes since form load.
   const targetPlant=head&&delegated?activePlant(body.workerPlant):member.plant;
   const target = !delegated ? 'worker.email=actor.email' : head ? supervised :
     "actor.coordinator=1 AND worker.role='Employee' AND worker.shop_floor=1 AND worker.email<>actor.email AND worker.plant=actor.plant AND worker.department=actor.department";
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
   if(!a||(!headCancel&&member.role!==a[0]))fail(403,'This action is unavailable for your login.');
   const id=Number(body.id);let extra='',params=[];
   const event=audit(a[3]);
   let nextStatus=a[2];
   let constraint=where;
   let scopeArgs=args;
   if(headCancel){
     constraint='requested_by=?';
     scopeArgs=[uid];
   }else if(member.role==='HOD' && trial){
     constraint+=' AND uid<>? AND (requested_by IS NULL OR requested_by<>?)';
     scopeArgs=[...args,member.person,uid];
   }else if(member.role==='HOD'){
     const pass=await run('SELECT * FROM routed_passes WHERE id=? AND status=\'Pending\' AND '+where,id,...args).first();
     if(!pass || pass.uid===member.person || pass.requested_by===uid)fail(409,'This pass is outside your approval scope.');
     activePlant(member.plant);
     activePlant(pass.plant);
      const {route,completed,any}=approvalProgress(pass,JSON.parse(pass.history));
      if(route && !route[completed]?.includes(member.email))fail(409,'Another approver is required first.');
     if(body.action==='approve' && route && completed+1<route.length)nextStatus='Pending';
     event.decision=body.action;
      if(route && body.action==='approve')event.label=any?'Approved by one of the assigned HODs':'HOD approval '+(completed+1)+' of '+route.length;
     constraint='history=? AND EXISTS (SELECT 1 FROM routed_passes r WHERE r.id=passes.id AND r.route IS ?)';
     scopeArgs=[pass.history,pass.route];
   }
   if(body.action==='exit'){activePlant(member.plant);extra=' AND pass_date=?';params=[istDay(now)]}
   const stamp=body.action==='exit'?',out_at=?':body.action==='return'?',in_at=?':'';
   if(body.action==='reject')event.note=field(body.reason,250);
   const result=await run('UPDATE '+passTable+' SET status=?,updated=?,history=json_insert(history,\'$[#]\',json(?))'+stamp+' WHERE id=? AND '+constraint+(body.action==='cancel'?" AND status IN ('Pending','Approved')":' AND status=?')+extra,nextStatus,now,JSON.stringify(event),...(stamp?[now]:[]),id,...scopeArgs,...(body.action==='cancel'?[]:[a[1]]),...params).run();
   if(!result.meta.changes)fail(409,'The pass is outside your scope, has changed, or is unavailable for this action. Refresh the register.');
   return json({id});
 }
 fail(404,'Unknown request.');
}
export default {async fetch(req,env){
 const url=new URL(req.url);
 try {
   if(url.pathname.startsWith('/api/'))return await api(req,env,url);
   const name=['/','/login','/admin','/test'].includes(url.pathname)?'index.html':url.pathname.slice(1);
   if(!Object.hasOwn(assets,name))return new Response('Not found',{status:404});
   return new Response(assets[name],{headers:{'content-type':({'index.html':'text/html','app.js':'application/javascript','access.js':'application/javascript','style.css':'text/css'})[name]+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
 }catch(e){const duplicate=String(e.message).includes('UNIQUE constraint');return json({error:e.status?e.message:duplicate?'This employee already has an open exit or a duplicate employee code in this plant.':'The server could not complete the request. Please retry.'},e.status||(duplicate?409:500))}
}};
