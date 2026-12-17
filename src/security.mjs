// Bundled with the worker. Keep passwords, activation codes, private pass reasons
// and free-text searches out of the audit log.
const auditedActions=new Set(['member','activation','reset-password','disable','plant','plant-status','department','correction']
  .map(name=>'/api/manage/'+name));

async function recordSecurity(db,actor,action,target,details){
  await db.prepare('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)')
    .bind(Date.now(),actor,action,target,JSON.stringify(details)).run();
}
async function accessSnapshot(db,action,data){
  const first=(q,...args)=>db.prepare(q).bind(...args).first();
  if(action==='correction'){
    const id=Number(data.id);
    return {target:String(id),row:await first('SELECT out_at,in_at FROM passes WHERE id=?',id)};
  }
  if(action==='plant'||action==='plant-status'){
    if(data.create&&!data.plant)return {row:null};
    const plant=plantId(data.plant);
    return {target:String(plant),row:await first('SELECT name,enabled FROM plant_names WHERE plant=?',plant)??null};
  }
  if(action==='department'){
    const plant=plantId(data.plant),name=field(data.name,80).replace(/\s+/g,' ');
    return {target:plant+'/'+name,row:await first('SELECT approvers,hod_email FROM departments WHERE plant=? AND name=?',plant,name)??null};
  }
  const account=action!=='member'?assignmentKey(data.email):
    data.currentEmail?assignmentKey(data.currentEmail):data.rosterOnly?null:field(data.code,40).toLowerCase()+'@chandansteel.net';
  const fields='SELECT plant,employee_code,department,role,coordinator,enabled,shop_floor,approvers,register_access FROM members WHERE ';
  if(account)return {target:account,row:await first(fields+'email=?',account)??null};
  return {target:data.plant+'/'+data.code,row:await first(fields+'plant=? AND employee_code=? AND enabled=1',
    plantId(data.plant),field(data.code,40).toUpperCase())??null};
}

export async function expirePasses(db){
  const stamp=Date.now();
  const item=JSON.stringify({actor:'GatePass',role:'System',label:'Unused approval expired',time:stamp});
  await db.prepare("UPDATE passes SET status='Expired',updated=?,history=json_insert(history,'$[#]',json(?)) WHERE status='Approved' AND pass_date<?")
    .bind(stamp,item,istDay(stamp)).run();
}

async function exportRows(db,actor,filters,plants,rows,admin){
  const {page,from='',to='',status='',plant=0,search=''}=filters;
  const date=/^(?:\d{4}-\d\d-\d\d)?$/;
  const pages=admin?['Pass register','Approvals']:['Overview','My requests','Gate desk','Approvals','Register'];
  if(!pages.includes(page)||!Number.isSafeInteger(plant)||plant<0||typeof search!=='string'||search.length>256||
    !['','Pending','Approved','Out','Returned','Rejected','Cancelled','Expired','Overdue','Returned today'].includes(status)||
    typeof from!=='string'||typeof to!=='string'||!date.test(from)||!date.test(to)||(from&&to&&from>to))
    fail(400,'Check the register filters.');
  const labels=new Map(plants.map(p=>[p.id,p.code+' · '+p.name]));
  const result=[],now=Date.now(),term=search.toLowerCase();
  for(const p of rows){
    if((from&&p.pass_date<from)||(to&&p.pass_date>to)||(plant&&p.plant!==plant)||
      (p.readOnly&&page!=='Register')||(page==='My requests'&&!p.initiated)||
      (page==='Approvals'&&(p.status!=='Pending'||(!admin&&!p.canDecide)))||
      (page==='Gate desk'&&!['Approved','Out'].includes(p.status)))continue;
    if(status&&status!==p.status&&!(status==='Overdue'&&p.status==='Out'&&p.due<now)&&
      !(status==='Returned today'&&p.in_at&&istDay(p.in_at)===istDay(now)))continue;
    const id='GP-'+String(p.plant).padStart(2,'0')+'-'+String(p.id).padStart(5,'0');
    const location=labels.get(p.plant)||'Plant '+p.plant;
    const actor=p.history[0]?.actor;
    if(term&&![id,p.name,p.employee_code,p.department,location,actor].join(' ').toLowerCase().includes(term))continue;
    result.push([id,p.pass_date,location,p.name,p.employee_code,actor,p.delegated?'On behalf':'Self',p.department,p.stage==='authorization'?'Pending Authorization Approval':p.stage==='hod'?'Pending HOD Approval':p.status,
      ...[p.due,p.out_at,p.in_at].map(t=>t?new Date(t+19800000).toISOString().slice(0,16).replace('T',' '):'')]);
  }
  await recordSecurity(db,actor,'register.export',page,{plant,from,to,status,searchApplied:!!term,count:result.length});
  return json({rows:result});
}
