import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID,createHash } from 'node:crypto';
import { join } from 'node:path';

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const clean=x=>String(x??'').trim();
const key=x=>clean(x).replace(/\s+/g,' ').toUpperCase();
const signature=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const required=['code','name','branch','department','manager','status'];
const optional=['designation','joining_date','enroll_no','grade','leaving'];
const intervals=[5,15,30,60,240,1440];
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
function date(value){
  let s=clean(value);
  if(!s)return '';
  const d=/^(\d\d?)[\/.\-](\d\d?)[\/.\-](\d{4})$/.exec(s);
  if(d)s=d[3]+'-'+d[2].padStart(2,'0')+'-'+d[1].padStart(2,'0');
  return /^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s)?s:null;
}

export function sqlServer(input){
  return new Promise((resolve,reject)=>{
    const child=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./hrms-sql.ps1',import.meta.url))],
      {windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:90000});
    let result='';
    const problem=message=>reject(Object.assign(new Error(message),{status:502}));
    child.on('error',()=>problem('The Windows SQL connector could not start.'));
    child.stdin.on('error',()=>problem('The SQL connector stopped.'));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',part=>{
      result+=part;
      if(result.length>24*1024*1024){child.kill();problem('View data too large. Reduce the selected columns.')}
    });
    child.on('close',()=>{
      try{
        const data=JSON.parse(result.trim());
        if(data.error)problem(data.error);else resolve(data);
      }catch{problem('The Windows SQL connector timed out or could not run. Check the server and script permissions.')}
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function target(body){
  const server=clean(body.server),database=clean(body.database),port=Number(body.port),auth=body.auth;
  if(!/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(server)||!Number.isInteger(port)||port<1||port>65535)
    fail('Enter a SQL Server host name or IPv4 address and a TCP port.');
  if(!database||database.length>128||!['sql','windows'].includes(auth))fail('Choose a database and authentication method.');
  const username=auth==='sql'?clean(body.username):'';
  if(auth==='sql'&&(!username||username.length>128))fail('Enter the read-only SQL login.');
  return {server,port,database,auth,username,trustServerCertificate:false};
}
const directFields={code:'EmployeeCode',name:'EmployeeFullName',branch:'BranchName',department:'Department',
  manager:'ReportingManagerCode',status:'EmploymentStatus',designation:'Designation',joining_date:'JoiningDate',
  enroll_no:'EnrollNo',grade:'Grade',leaving:'LeavingDate'};
function mapped(draft,body){
  if(draft.connection.view?.id===-1)body={branches:body.branches,mapping:directFields,active:'Active',inactive:'Inactive'};
  const mapping={};
  for(const field of [...required,...optional]){
    const col=body.mapping?.[field];
    if(!col&&!required.includes(field))continue;
    if(!draft.columns?.includes(col)||Object.values(mapping).includes(col))fail('Map each required field to a different column.');
    mapping[field]=col;
  }
  const values=s=>[...new Set(clean(s).split(',').map(key).filter(Boolean))];
  const active=values(body.active),inactive=values(body.inactive);
  if(!active.length||!inactive.length||active.some(v=>inactive.includes(v)))fail('Provide separate active and inactive status values.');
  const branches=[];
  for(const pair of body.branches||[]){
    const name=key(pair.name);
    if(!name||branches.some(b=>b.name===name)||!Number.isInteger(pair.plant))fail('Check the branch mappings.');
    branches.push({name,plant:pair.plant});
  }
  return {...draft.connection,mapping,active,inactive,branches};
}

// Source rows are never used as SQL identifiers. Match employees once by normalized code.
// Group by HRMS company/branch ID so label changes cannot undo a plant merge.
const mergedBranches=new Map();
for(const [target,ids] of [
  ['3/15 ANGLE & FLAT BAR',['3/15','4/26']],
  ['3/16 NSTP',['3/16','3/19','4/30','4/27','2/3']],
  ['3/14 FORGING',['3/14','4/28']],
  ['3/22 MUMBAI OFFICE',['3/22','2/2','3/11']]
]){
  for(const id of ids)mergedBranches.set(id,target);
}
function directBranch(name){
  return mergedBranches.get(clean(name).split(/\s+/)[0])??name;
}
function groupedBranches(branches){
  const totals=new Map();
  for(const branch of branches){
    const name=directBranch(branch.name);
    totals.set(name,(totals.get(name)||0)+branch.count);
  }
  return [...totals].map(([name,count])=>({name,count}));
}
export function planRoster(rows,config,state){
  if(!Array.isArray(rows)||!rows.length)fail('The HRMS employee source is empty. The roster has not changed.');
  const result=[],problems=[],warnings=[],byId=new Map(),emails=new Set(),seen=new Set(),plants=new Map();
  const summary={added:0,updated:0,disabled:0,unchanged:0,missing:0};
  const branchKeys=new Map();
  for(const p of state.plants){
    const id=p.name.match(/^(\d+\/\d+)\s+/)?.[1];
    if(id&&config.view?.id===-1)branchKeys.set(id,p);
    const code='CH'+String(p.plant).padStart(2,'0');
    for(const label of [p.name,code,code+' · '+p.name])plants.set(key(label),p);
  }
  for(const b of config.branches){
    const p=state.plants.find(p=>p.plant===b.plant);
    if(!p)fail('Unknown plant in branch mapping.');
    if(plants.has(b.name)&&plants.get(b.name).plant!==p.plant)fail('This branch already matches another plant. Check the branch mapping.');
    plants.set(b.name,p);
  }
  for(const m of state.members){
    const code=key(m.employee_code);
    byId.set(code,byId.has(code)?null:m);
    emails.add(m.email.toLowerCase());
  }
  const incoming=new Map();
  for(const [index,r] of rows.entries()){
    const code=key(r.code),label=code||'Row '+(index+1);
    const issue=msg=>problems.push({code:label,message:msg});
    if(!/^[A-Z0-9_-]{1,40}$/.test(code)){issue('Invalid employee code');continue}
    if(seen.has(code)){issue('Duplicate employee code in view');continue}
    seen.add(code);
    const old=byId.get(code);
    if(old===null){issue('Multiple local records share this code');continue}
    const status=key(r.status),leave=date(r.leaving);
    if(!config.active.includes(status)&&!config.inactive.includes(status)){issue('Unrecognised employment status');continue}
    if(leave===null){issue('Invalid leaving date');continue}
    const active=Number(config.active.includes(status)&&(!leave||leave>day()));
    if(!active&&!old)continue;
    const branch=key(config.view?.id===-1?directBranch(r.branch):r.branch);
    const plant=plants.get(branch)||branchKeys.get(branch.split(' ')[0]);
    if(active&&!plant){issue('Map branch '+clean(r.branch).slice(0,100)+' to a plant');continue}
    if(active&&!plant.enabled){
      warnings.push({code,message:'Plant disabled. Profile changes skipped.'});
      continue;
    }
    const email=old?.email||code.toLowerCase()+'@chandansteel.net';
    if(!old&&emails.has(email)){issue('Email already belongs to another login');continue}
    const name=active?clean(r.name):old.name;
    let department=active?clean(r.department).replace(/\s+/g,' '):old.department;
    if(active&&config.view?.id===-1){
      if(!department){
        department=old?.department||'Unassigned';
        warnings.push({code,message:'No HRMS department. Using '+department+'. Review approval routing.'});
      }
      if(!key(r.manager))warnings.push({code,message:'No eligible direct manager. Check approval routing.'});
    }
    if(!name||name.length>120||!department||department.length>80){issue('Invalid name or department');continue}
    const profile={name,department,plant:active?plant.plant:old.plant,enabled:active?(old?.enabled??1):0};
    for(const field of ['designation','joining_date','enroll_no','grade']){
      const value=active&&config.mapping[field]?clean(r[field]):old?.[field]||'';
      profile[field]=field==='joining_date'?date(value):value;
      if(profile[field]===null||value.length>({designation:120,joining_date:10,enroll_no:40,grade:80})[field])issue('Check '+field);
    }
    if(active&&old&&!old.enabled)warnings.push({code,message:'Disabled locally. Review before reactivating.'});
    incoming.set(code,{code,email,profile,old,active,manager:active?key(r.manager):''});
  }
  for(const m of state.members){
    if(m.hr_active===1&&m.enabled&&!seen.has(key(m.employee_code))){
      summary.missing++;
      warnings.unshift({code:m.employee_code,message:'Missing from HRMS. HR must confirm access by the next shift. No automatic change.'});
    }
  }
  for(const item of incoming.values()){
    const {code,email,profile,active,manager,old}=item;
    const head=incoming.get(manager);
    const eligible=head&&head!==item&&head.active&&head.profile.enabled&&head.old?.role!=='Gate'&&!head.email.startsWith('worker:');
    const boss=eligible?head.email:null;
    if(manager&&!boss)warnings.push({code,message:'Manager '+manager.slice(0,40)+' unavailable. Check the assigned approval route.'});
    const changes=old?Object.keys(profile).filter(k=>(old[k]??'')!==profile[k]):[];
    if(old&&(old.hr_active!==active||old.hr_manager!==boss))changes.push('HRMS link');
    if(old&&active&&(changes.includes('plant')||changes.includes('department')))
      warnings.push({code,message:'Transfer. HR must review roles and plant permissions before the next shift.'});
    const action=!old?'added':old.enabled&&!active?'disabled':changes.length?'updated':'unchanged';
    summary[action]++;
    result.push({code,email,active,boss,profile,action,changes});
  }
  return {result,summary,problems,warnings};
}
export function createHrms(sql,{forgetSessions,connector=sqlServer,targets=()=>[]}){
  function approved(connection){
    const c=target(connection);
    const ok=targets().some(t=>t.server?.toLowerCase()===c.server.toLowerCase()&&
      t.port===c.port&&t.database===c.database&&t.auth===c.auth&&
      (c.auth==='windows'||t.username===c.username));
    if(!ok||connection.trustServerCertificate!==false)
      fail('IT must approve this HRMS destination and login. Server certificate verification is required.',403);
    return c;
  }
  const connect=input=>{
    const verified=approved(input.connection);
    return connector({...input,connection:{...input.connection,...verified}});
  };
  async function atomic(fn){
    if(sql.transaction)return sql.transaction(fn);
    sql.exec('BEGIN IMMEDIATE');
    try{await fn(sql);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}
  }
  const event=(db,at,actor,action,details)=>db.prepare('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)')
    .run(at,actor,action,'HRMS',JSON.stringify(details));
  const getConfig=()=>sql.prepare('SELECT * FROM hrms_config WHERE id=1').get();
  const roster=async(db=sql)=>({
    plants:await db.prepare('SELECT * FROM plant_names ORDER BY plant').all(),
    members:await db.prepare(`SELECT email,employee_code,name,department,plant,role,enabled,designation,
        joining_date,enroll_no,grade,hr_active,hr_manager FROM hrms_members ORDER BY email`).all()
  });
  let draft,preview,busy=null;
  function log(source,actor,status,summary,details,db=sql){
    return db.prepare('INSERT INTO hrms_runs(started,source,actor,status,summary,details) VALUES(?,?,?,?,?,?)')
      .run(Date.now(),source,actor,status,JSON.stringify(summary),JSON.stringify(details.slice(0,500)));
  }
  async function status(){
    const saved=await getConfig();
    const runs=(await sql.prepare('SELECT * FROM hrms_runs ORDER BY id DESC LIMIT 10').all())
      .map(r=>({...r,summary:JSON.parse(r.summary),details:JSON.parse(r.details)}));
    return {configured:!!saved,settings:saved?JSON.parse(saved.settings):null,auto:Boolean(saved?.auto),
      minutes:saved?.minutes||15,last:saved?.last_success,next:saved?.next_at,runs,busy};
  }
  async function prepare(connection,sealed){
    const state=await roster();
    const linked=connection.view.id===-1?state.members.filter(m=>m.hr_active===1).map(m=>m.employee_code):[];
    const {rows}=await connect({action:'read',connection,sealed,linked});
    return {...planRoster(rows,connection,state),connection,sealed,stamp:signature(state),token:randomUUID(),expires:Date.now()+600000};
  }
  async function apply(plan,source,actor){
    if(!plan||plan.expires<Date.now())fail('Preview expired. Run a fresh preview.',409);
    if(plan.problems.length)fail('Fix the flagged records before syncing.',409);
    const {result,summary,connection,sealed}=plan;
    // New logins have no credential until an individual finishes activation.
    const now=Date.now();
    approved(connection);
    const save=async db=>{
      const state=await roster(db);
      if(signature(state)!==plan.stamp)fail('Roster changed. Preview again.',409);
      if(db.syncMembers){
        await db.syncMembers(result.map(r=>({...r.profile,email:r.email,code:r.code,action:r.action,
          boss:r.boss,active:r.active,person:'person:'+randomUUID(),hash:null})),now);
      }else{
    const insert=db.prepare(`INSERT INTO members(email,employee_code,name,department,plant,designation,joining_date,enroll_no,grade,
       enabled,person_id,role,password_hash) VALUES(?,?,?,?,?,?,?,?,?,1,?,'Employee',?)`);
    const update=db.prepare(`UPDATE members SET name=?,department=?,plant=?,designation=?,joining_date=?,enroll_no=?,grade=?,enabled=?,password_hash=CASE WHEN ?=0 THEN NULL ELSE password_hash END WHERE email=?`);
    const link=db.prepare(`INSERT INTO hrms_links(email,manager_email,active,last_seen) VALUES(?,?,?,?)
       ON CONFLICT(email) DO UPDATE SET manager_email=excluded.manager_email,active=excluded.active,last_seen=excluded.last_seen`);
      for(const r of result){
        const p=r.profile;
        const fields=[p.name,p.department,p.plant,p.designation,p.joining_date,p.enroll_no,p.grade];
        if(r.action==='added')insert.run(r.email,r.code,...fields,'person:'+randomUUID(),null);
        else if(r.action!=='unchanged')update.run(...fields,p.enabled,p.enabled,r.email);
        link.run(r.email,r.boss,r.active,now);
      }
      }
      await db.prepare(`INSERT INTO hrms_config(id,settings,protected_password,last_success) VALUES(1,?,?,?)
        ON CONFLICT(id) DO UPDATE SET settings=excluded.settings,protected_password=excluded.protected_password,last_success=excluded.last_success,
        next_at=CASE WHEN auto=1 THEN excluded.last_success+minutes*60000 END`).run(JSON.stringify(connection),sealed||null,now);
      const byEmail=new Map(state.members.map(m=>[m.email,m]));
      const scope=(m)=>m?{plant:m.plant,department:m.department,enabled:m.enabled,manager:m.hr_manager,active:m.hr_active}:null;
      const changes=result.filter(r=>r.action!=='unchanged').map(r=>({
        account:r.email,before:scope(byEmail.get(r.email)),after:scope({...r.profile,hr_manager:r.boss,hr_active:r.active})
      }));
      if(result.some(r=>r.action==='disabled'))
        await db.prepare("UPDATE admin_access SET enabled=0 WHERE enabled=1 AND owner_id IN (SELECT 'grant:' || email FROM members WHERE enabled=0)").run();
      if(changes.length)await event(db,now,actor,'hrms.access',changes);
      if(source==='Setup')await event(db,now,actor,'hrms.configuration',{...target(connection),view:connection.view.id});
      await log(source,actor,'Success',summary,plan.warnings,db);
    };
    await atomic(save);
    for(const r of result)if(r.action==='disabled'||r.action==='updated')forgetSessions(r.email);
    preview=null;
  }
  async function synchronize(source,actor,task){
    if(busy)fail('Another sync is in progress.',409);
    busy={phase:'Reading HRMS'};
    try{
      const plan=await task();
      if(!plan.result.length&&!plan.problems.length)fail('No existing or active employees were matched. Check the branch and employment status mapping.');
      if(plan.problems.length){
        await log(source,actor,'Blocked',{},plan.problems);
        return {blocked:true};
      }
      await apply(plan,source,actor);
      return {summary:plan.summary};
    }catch(error){
      const message=error.status?error.message:'Sync failed. No roster changes saved.';
      await log(source,actor,'Failed',{},[{code:'Sync',message}]);
      fail(message,error.status||500);
    }finally{
      busy=null;
      await sql.prepare('UPDATE hrms_config SET next_at=?+minutes*60000 WHERE auto=1').run(Date.now());
    }
  }
  async function runSaved(source,actor){
    const saved=await getConfig();
    if(!saved)fail('Set up and confirm the first sync.');
    return synchronize(source,actor,()=>prepare(JSON.parse(saved.settings),saved.protected_password));
  }
  async function tick(){
    if(preview?.expires<Date.now())preview=null;
    if(draft?.expires<Date.now())draft=null;
    const c=await getConfig();
    if(c?.auto&&c.next_at<=Date.now()&&!busy)await runSaved('Scheduled','Scheduler');
  }
  async function request(body,actor){
    const action=body.action;
    if(action==='status')return status();
    if(busy)fail('Wait for the current sync to finish.',409);
    const saved=await getConfig();
    if(action==='schedule'){
      if(!saved||!intervals.includes(body.minutes)||typeof body.auto!=='boolean')fail('Check the schedule.');
      if(body.auto)approved(JSON.parse(saved.settings));
      await atomic(async db=>{
        const before=await db.prepare('SELECT auto,minutes FROM hrms_config WHERE id=1').get();
        await db.prepare('UPDATE hrms_config SET auto=?,minutes=?,next_at=? WHERE id=1')
          .run(Number(body.auto),body.minutes,body.auto?Date.now()+body.minutes*60000:null);
        await event(db,Date.now(),actor,'hrms.schedule',{before,after:{auto:body.auto,minutes:body.minutes}});
      });
      return status();
    }
    if(action==='sync')return runSaved('Manual',actor);
    if(action==='test'){
      if(body.trustServerCertificate!==undefined&&body.trustServerCertificate!==false)fail('Server certificate verification is required.');
      const c=target(body);
      const same=saved&&!JSON.parse(saved.settings).trustServerCertificate&&signature(target(JSON.parse(saved.settings)))===signature(c);
      const password=c.auth==='sql'?body.password||'':'';
      const sealed=same&&!password?saved.protected_password:null;
      if(typeof password!=='string'||password.length>128||c.auth==='sql'&&!password&&!sealed)fail('Enter the SQL login password for this connection.');
      const result=await connect({action,connection:c,password,sealed});
      result.views=[{id:-1,schema:'HRMS',name:'Active employees and linked departures (all plants)'},...result.views];
      const token=randomUUID();
      draft={token,connection:c,sealed:result.sealed,views:result.views,expires:Date.now()+1800000};
      preview=null;
      return {token,views:result.views,account:c.auth==='windows'?result.account:c.username};
    }
    if(action==='confirm'){
      const p=preview;
      if(!p||p.token!==body.token||p.problems.length)fail('Run a new preview before saving.',409);
      return synchronize('Setup',actor,()=>p);
    }
    const d=draft;
    if(!d||d.expires<Date.now()||body.token!==d.token)fail('Test the connection again.',409);
    if(action==='columns'){
      const view=d.views.find(v=>v.id===Number(body.id));
      if(!view)fail('Choose a listed SQL view.');
      const connection={...d.connection,view};
      const source=await connect({action,connection,sealed:d.sealed});
      const columns=view.id===-1?Object.values(directFields):source.columns;
      d.connection=connection;d.columns=columns;preview=null;
      return view.id===-1?{columns,branches:groupedBranches(source.branches)}:{columns};
    }
    if(action==='preview'){
      const config=mapped(d,body);
      const p=await prepare(config,d.sealed);
      if(d!==draft)fail('The connection changed. Test again.',409);
      if(!p.result.length&&!p.problems.length)fail('No existing or active employees were matched. Check the branch and employment status mapping.');
      preview=p;
      const sample=p.result.filter(r=>r.action!=='unchanged').sort((a,b)=>Number(b.action==='disabled')-Number(a.action==='disabled'))
        .slice(0,100).map(r=>({code:r.code,name:r.profile.name,action:r.action,changes:r.changes,manager:r.boss}));
      return {summary:p.summary,sample,token:p.token,problems:p.problems.slice(0,500),warnings:p.warnings.slice(0,500),errorCount:p.problems.length};
    }
    fail('Unknown HRMS operation.');
  }
  return {request,tick};
}
