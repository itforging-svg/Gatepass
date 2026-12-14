const roleNames=['Employee','HOD','Gate'];
const istDay=stamp=>new Date(stamp+19800000).toISOString().slice(0,10);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
function field(value,max=120){if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail(400,'Complete all fields within the displayed limits.');return value.trim()}
function plantId(value){const n=Number(value);if(!Number.isInteger(n)||n<1||n>9)fail(400,'Choose a valid plant.');return n}
const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
function formEmail(value){const email=field(value,250).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Enter a valid sign-in email.');return email}
// Preserve the original account ID on legacy passes. A worker can receive a
// pass before first sign-in, so the roster identity must survive that sign-in.
const personSql = "COALESCE(person_id, uid, 'roster:' || email)";
function scope(member, uid) {
  if (member.role === 'HOD') return ['plant=? AND department=?', [member.plant, member.department]];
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
async function api(req,env,url){
 const db=env.DB,uid=req.headers.get('oai-authenticated-user-id'),email=req.headers.get('oai-authenticated-user-email')?.toLowerCase();
 if(!uid||!email)fail(401,'Sign in with your individual account.');
 const manager=email===env.ACCESS_MANAGER_EMAIL?.toLowerCase();
 const run=(sql,...args)=>db.prepare(sql).bind(...args);
 // Bind a provisioned account to its verified Site identity on first sign-in.
 await run("UPDATE members SET person_id=COALESCE(person_id,'roster:' || email),uid=? WHERE email=? AND uid IS NULL AND enabled=1 AND email LIKE '%@%'",uid,email).run();
 const member=await run(`SELECT email,name,employee_code,plant,department,role,coordinator,
   ${personSql} AS person FROM members WHERE uid=? AND enabled=1`,uid).first();
 const path=url.pathname, get=req.method==='GET';
 if(!get && (req.method!=='POST'||req.headers.get('origin')!==url.origin||!req.headers.get('content-type')?.startsWith('application/json')))fail(403,'This request must come from the gate pass app.');
 const body=get?{}:await req.json().catch(()=>fail(400,'Invalid request.'));
 if(path==='/api/session'&&get){
   const names=(await db.prepare('SELECT plant,name FROM plant_names').all()).results;
   const profile = member ? { ...member, person: undefined } : null;
   return json({email,manager,member:profile,plants:Array.from({length:9},(_,i)=>({id:i+1,name:names.find(p=>p.plant===i+1)?.name||'Plant '+String(i+1).padStart(2,'0')}))});
 }
 if(path.startsWith('/api/manage/')){
   if(!manager)fail(403,'Only the access manager can change assignments.');
   if(path==='/api/manage/members'&&get)return json((await db.prepare('SELECT email,name,employee_code,plant,department,role,enabled,coordinator,shop_floor FROM members ORDER BY plant,name').all()).results);
   if(path==='/api/manage/plant'&&!get){await run('INSERT INTO plant_names(plant,name) VALUES(?,?) ON CONFLICT(plant) DO UPDATE SET name=excluded.name',plantId(body.plant),field(body.name,70)).run();return json({ok:true})}
   if(path==='/api/manage/member'&&!get){
     const { role } = body;
     if (!roleNames.includes(role)) fail(400,'Choose an operational role.');
     const rosterOnly = body.rosterOnly === true;
     if (rosterOnly && (role !== 'Employee' || body.coordinator)) fail(400,'A shop-floor worker requires an employee record.');
     const account = rosterOnly ? (body.email || 'worker:' + crypto.randomUUID()) : formEmail(body.email);
     if (rosterOnly && !workerKey.test(account)) fail(400,'Invalid worker record.');
     const coordinator = role === 'Employee' && body.coordinator === true ? 1 : 0;
     const shopFloor = role === 'Employee' && (rosterOnly || body.shopFloor === true) ? 1 : 0;
     await run(`INSERT INTO members(email,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor)
       VALUES(?,?,?,?,?,?,1,?,?,?)
       ON CONFLICT(email) DO UPDATE SET name=excluded.name,employee_code=excluded.employee_code,
       plant=excluded.plant,department=excluded.department,role=excluded.role,enabled=1,coordinator=excluded.coordinator,shop_floor=excluded.shop_floor`,
       account,field(body.name),field(body.code,40).toUpperCase(),plantId(body.plant),
       field(body.department,80).replace(/\s+/g,' '),role,coordinator,'person:'+crypto.randomUUID(),shopFloor).run();
     return json({ok:true});
   }
   if(path==='/api/manage/disable'&&!get){await run('UPDATE members SET enabled=0 WHERE email=?',assignmentKey(body.email)).run();return json({ok:true})}
   fail(404,'Unknown management action.');
 }
 if(!member)fail(403,'Ask the access manager to assign your email to a plant and role.');
 if (path === '/api/workers' && get) {
   if (member.role !== 'Employee' || !member.coordinator) fail(403,'Coordinator access required.');
   const workers = await run(`SELECT employee_code,name FROM members
     WHERE enabled=1 AND role='Employee' AND shop_floor=1 AND plant=? AND department=? AND email<>?
     ORDER BY name,employee_code`,member.plant,member.department,member.email).all();
   return json(workers.results);
 }
 const [where,args]=scope(member,uid),now=Date.now();
 if(path==='/api/passes'&&get){
   const rows=(await run('SELECT * FROM passes WHERE '+where+' ORDER BY updated DESC,id DESC',...args).all()).results;
   return json(rows.map(p=>{const {uid:owner,request_key,requested_by,history,...view}=p;
     view.history=JSON.parse(history);
     view.delegated=Boolean(view.history[0]?.onBehalf);
     view.canDecide=member.role==='HOD' && owner!==member.person && requested_by!==uid;
     view.status=p.status==='Approved'&&p.pass_date<istDay(now)?'Expired':p.status;
     if(member.role==='Gate'){delete view.reason;view.history=view.history.map(({note,...e})=>e)}
     return view;
   }));
 }
 const audit=(label,note)=>({label,actor:member.name,role:member.role,email,time:now,...(note?{note}:{})});
 if(path==='/api/passes'&&!get){
   if(member.role!=='Employee')fail(403,'Only employees can initiate a pass.');
   const reason=field(body.reason,500),date=field(body.date,10),due=Number(body.due),key=field(body.key,36);
   if(!/^[0-9a-f-]{36}$/i.test(key)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isSafeInteger(due)||due<=now||due>now+366*86400000||date<istDay(now)||date>istDay(due))fail(400,'Choose a current or future pass date and a return time within one year.');
   const delegated = body.workerCode !== undefined;
   if (delegated && !member.coordinator) fail(403,'Only coordinators can request passes for a worker.');
   const code = delegated ? field(body.workerCode,40) : member.employee_code;
   const request = audit(delegated ? 'Submitted on behalf of employee' : 'Requested');
   if (delegated) request.onBehalf = true;
   // Resolve both the requester and worker again inside the write, including
   // the department boundary and any permission changes since form load.
   const target = delegated ? 'actor.coordinator=1 AND worker.shop_floor=1 AND worker.email<>actor.email' : 'worker.email=actor.email';
   await run(`INSERT INTO passes(request_key,uid,name,employee_code,plant,department,pass_date,due,
       reason,status,updated,history,requested_by)
     SELECT ?,COALESCE(worker.person_id,worker.uid,'roster:' || worker.email),
       worker.name,worker.employee_code,worker.plant,worker.department,?,?,?,'Pending',?,?,actor.uid
     FROM members actor JOIN members worker
       ON actor.plant=worker.plant AND actor.department=worker.department
     WHERE actor.uid=? AND actor.enabled=1 AND actor.role='Employee' AND actor.plant=? AND actor.department=?
       AND worker.enabled=1 AND worker.role='Employee' AND worker.employee_code=? AND ${target}
     ON CONFLICT(request_key) DO NOTHING`,
     key,date,due,reason,now,JSON.stringify([request]),uid,member.plant,member.department,code).run();
   const saved=await run('SELECT id FROM passes WHERE requested_by=? AND request_key=? AND employee_code=?',uid,key,code).first();
   if(!saved) fail(409,'The employee or assignment has changed. Reopen the form and select an active worker in your department.');
   return json(saved);
 }
 if(path==='/api/action'&&!get){
   const actions={approve:['HOD','Pending','Approved','Approved by HOD'],reject:['HOD','Pending','Rejected','Rejected by HOD'],exit:['Gate','Approved','Out','Exit recorded'],return:['Gate','Out','Returned','Return recorded'],cancel:['Employee','Pending','Cancelled','Pass cancelled']};
   const a=Object.hasOwn(actions,body.action)?actions[body.action]:null;if(!a||member.role!==a[0])fail(403,'This action is unavailable for your login.');
   const id=Number(body.id);let extra='',params=[];
   if(member.role==='HOD'){extra=' AND uid<>? AND (requested_by IS NULL OR requested_by<>?)';params=[member.person,uid]}
   if(body.action==='exit'){extra=' AND pass_date=?';params=[istDay(now)]}
   const stamp=body.action==='exit'?',out_at=?':body.action==='return'?',in_at=?':'';
   const note=body.action==='reject'?field(body.reason,250):undefined;
   const result=await run('UPDATE passes SET status=?,updated=?,history=json_insert(history,\'$[#]\',json(?))'+stamp+' WHERE id=? AND '+where+(body.action==='cancel'?" AND status IN ('Pending','Approved')":' AND status=?')+extra,a[2],now,JSON.stringify(audit(a[3],note)),...(stamp?[now]:[]),id,...args,...(body.action==='cancel'?[]:[a[1]]),...params).run();
   if(!result.meta.changes)fail(409,'The pass is outside your scope, has changed, or is unavailable for this action. Refresh the register.');
   return json({id});
 }
 fail(404,'Unknown request.');
}
export default {async fetch(req,env){
 const url=new URL(req.url);
 try {
   if(url.pathname.startsWith('/api/'))return await api(req,env,url);
   const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
   if(!Object.hasOwn(assets,name))return new Response('Not found',{status:404});
   return new Response(assets[name],{headers:{'content-type':({'index.html':'text/html','app.js':'application/javascript','style.css':'text/css'})[name]+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
 }catch(e){const duplicate=String(e.message).includes('UNIQUE constraint');return json({error:e.status?e.message:duplicate?'This employee already has an open exit or a duplicate employee code in this plant.':'The server could not complete the request. Please retry.'},e.status||(duplicate?409:500))}
}};
