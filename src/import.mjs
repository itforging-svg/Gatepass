// Bundled with the worker by scripts/build.mjs. No uploaded files are retained.
const importProgress = new Map();
const rosterHeaders = ['plant code','employee id','full name','department','role','shop floor','hod ids'];
const masterHeaders=['employee code','employee full name','branch name','department','designation','joining date','enroll no','role'];
const optionalHeaders=['grade','shop floor','hod ids'];
const cleanHeader=h=>h.trim().toLowerCase().replace(/\s+/g,' ');
function joiningDate(value){
  if(!value)return '';
  const india=/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if(india)value=india[3]+'-'+india[2].padStart(2,'0')+'-'+india[1].padStart(2,'0');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01')return null;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?value:null;
}
function profileErrors({designation,joining_date,enroll_no,grade}){
  const errors=[];
  if(joining_date===null)errors.push('Use a valid Joining Date in DD-MM-YYYY or YYYY-MM-DD format.');
  for(const [label,value,limit] of [['Designation',designation,120],['Enroll No',enroll_no,40],['Grade',grade,80]]){
    if(typeof value!=='string'||value.length>limit||/[\n\t]/.test(value))errors.push(label+' must fit on one line up to '+limit+' characters.');
  }
  return errors;
}
const rosterRoles = new Map(['Employee','Coordinator','HOD','Gate','Worker'].map(r=>[r.toLowerCase(),r]));

function readRoster(csv) {
  if(typeof csv!=='string'||new TextEncoder().encode(csv).length>256*1024)
    fail(400,'The employee data exceeds 256 KB. Split it into smaller files.');
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(csv))
    fail(400,'Save this file as CSV UTF-8 and try again.');
  const text=csv.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const rows=[];
  let line=1,start=1,fields=[],value='',quoted=false,closed=false;
  for(let i=0;i<=text.length;i++){
    const ch=text[i]??'\n';
    if(quoted){
      if(ch==='"'){
        if(text[i+1]==='"'){value+='"';i++}
        else {quoted=false;closed=true}
      }else{
        if(ch==='\n')line++;
        value+=ch;
      }
    }else if(ch===','||ch==='\n'){
      fields.push(value.trim());
      if(fields.length>masterHeaders.length+optionalHeaders.length)fail(400,'Too many columns on row '+start+'. Use the template and quote fields that contain commas.');
      value='';closed=false;
      if(ch==='\n'){
        if(fields.some(Boolean))rows.push({line:start,fields});
        if(rows.length>501)fail(400,'Upload up to 500 records at a time.');
        fields=[];start=++line;
      }
    }else if(ch==='"'&&!value&&!closed)quoted=true;
    else if(closed||ch==='"')fail(400,'Check the double quotes on row '+start+'.');
    else value+=ch;
    if(value.length>2048)fail(400,'A field on row '+start+' is too long.');
  }
  if(quoted)fail(400,'Close the double quotes on row '+start+'.');
  const headers=rows.shift()?.fields.map(cleanHeader)||[];
  const master=headers.includes('employee code');
  const required=master?masterHeaders:rosterHeaders.slice(0,5);
  const allowed=[...required,...optionalHeaders];
  if(new Set(headers).size!==headers.length||headers.some(h=>!allowed.includes(h))||!required.every(h=>headers.includes(h)))
    fail(400,'Check the column headings against the template. Grade, Shop Floor and HOD IDs are optional.');
  if(!rows.length)fail(400,'Add at least one person below the header before uploading.');
  return rows.map(({line,fields})=>{
    const get=heading=>fields[headers.indexOf(heading)]||'';
    const plant=get(master?'branch name':'plant code');
    const id=get(master?'employee code':'employee id'),name=get(master?'employee full name':'full name');
    const [department,role,shop,hods]=['department','role','shop floor','hod ids'].map(get);
    return {line,master,plant,designation:get('designation'),joining_date:joiningDate(get('joining date')),
      enroll_no:get('enroll no'),grade:get('grade'),code:id.toUpperCase(),name,department:department.replace(/\s+/g,' '),
      role:rosterRoles.get(role.toLowerCase())||'',shop:shop.toLowerCase(),heads:hods?hods.toUpperCase().split(';').map(id=>id.trim()):[],
      errors:fields.length!==headers.length?['Column count differs from the header.']:[]};
  });
}

async function validateRoster(run,location,csv){
  const rows=readRoster(csv);
  const known=await run(`SELECT m.employee_code,m.email,m.plant,m.role,m.enabled,p.enabled AS active
    FROM members m LEFT JOIN plant_names p ON p.plant=m.plant`).all();
  const heads=new Map(),localIds=new Set(),loginIds=new Set(),emails=new Set(),seen=new Map();
  for(const m of known.results){
    const code=m.employee_code.toUpperCase();
    if(m.plant===location.id)localIds.add(code);
    if(!m.email.startsWith('worker:'))loginIds.add(code);
    emails.add(m.email.toLowerCase());
    if(m.role==='HOD'&&m.active&&m.enabled)heads.set(code,m.email);
  }
  for(const row of rows){
    const {line,plant,code,name,department,role,shop,errors}=row;
    if(row.master){
      const cleanName=location.name.replace(/^\d+\/\d+\s+/,'');
      const accepted=[location.name,cleanName,location.code,location.code+' · '+location.name,location.code+' · '+cleanName];
      if(!plant||!accepted.some(label=>cleanHeader(label)===cleanHeader(plant)))
        errors.push('Branch Name must match '+cleanName+' ('+location.code+').');
    }else if(plant.toUpperCase()!==location.code)errors.push('Plant Code must be '+location.code+'.');
    errors.push(...profileErrors(row));
    const email=code.toLowerCase()+'@chandansteel.net';
    if(!/^[A-Z0-9_-]{1,40}$/.test(code))errors.push('Enter a valid employee ID of 1 to 40 letters, digits, hyphens or underscores.');
    else if(localIds.has(code)||(role!=='Worker'&&(loginIds.has(code)||emails.has(email))))
      errors.push('ID already assigned. Use Manage for existing records.');
    if(seen.has(code))errors.push('Duplicate of row '+seen.get(code)+'.');
    else seen.set(code,line);
    if(!name||name.length>120||/[\n\t]/.test(name))errors.push('Enter a full name up to 120 characters.');
    if(!department||department.length>80)errors.push('Enter a department up to 80 characters.');
    if(!role)errors.push('Choose Employee, Coordinator, HOD, Gate or Worker.');
    if(!['','yes','no'].includes(shop))errors.push('Shop Floor must be Yes, No or blank.');
    if((['HOD','Gate'].includes(role)&&shop==='yes')||(role==='Worker'&&shop==='no'))
      errors.push('Shop Floor conflicts with the role.');
    if(role==='HOD'&&!errors.length)heads.set(code,email);
  }
  for(const row of rows){
    const {role,heads:ids,errors}=row;
    if(ids.length&&role==='Gate')errors.push('Leave HOD IDs blank for gate staff.');
    if(ids.includes(row.code))errors.push('A person cannot approve their own pass.');
    if(new Set(ids).size!==ids.length)errors.push('List each HOD once.');
    if(ids.some(id=>!heads.has(id)))errors.push('Use active HOD IDs or include those HODs in this file. Separate IDs with semicolons.');
    row.approvers=ids.map(id=>heads.get(id));
  }
  return rows;
}

async function importStaff({db,run,body,location,admin}){
  const plant=location.id;
  const rows=await validateRoster(run,location,body.csv);
  const invalid=rows.filter(r=>r.errors.length).length;
  const logins=rows.filter(r=>r.role!=='Worker').length;
  const signature=await digest(JSON.stringify([plant,location.name,rows]));
  if(body.action==='preview'){
    return json({invalid,logins,signature:invalid?null:signature,rows:rows.map(({approvers,...row})=>row)});
  }
  if(body.action!=='confirm'||invalid||signature!==body.signature)
    fail(409,'The file or assignments changed. Preview the file again.');
  if(importProgress.has(plant))fail(409,'An upload is already running for this plant.');
  const progress={done:0,total:rows.length};
  importProgress.set(plant,progress);
  try{
    const records=[];
    for(const row of rows){
      const worker=row.role==='Worker';
      records.push({email:worker?'worker:'+crypto.randomUUID():row.code.toLowerCase()+'@chandansteel.net',
        designation:row.designation,joining_date:row.joining_date,enroll_no:row.enroll_no,grade:row.grade,
        name:row.name,code:row.code,department:row.department,person:'person:'+crypto.randomUUID(),
        role:worker||row.role==='Coordinator'?'Employee':row.role,coordinator:Number(row.role==='Coordinator'),
        shop:Number(worker||row.shop==='yes'),route:row.approvers.length?JSON.stringify(row.approvers):null});
      progress.done++;
    }
    // Recheck mappings and conflicts before the atomic import.
    const latest=await validateRoster(run,location,body.csv);
    if(await digest(JSON.stringify([plant,location.name,latest]))!==signature)
      fail(409,'Assignments changed while preparing the upload. Preview the file again.');
    const id=crypto.randomUUID();
    // The count constraint on the audit row aborts the entire batch if the plant was paused.
    await db.batch([
      run('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)',
        Date.now(),admin,'staff.import',id,JSON.stringify({plant,grants:records.map(({email,role,coordinator,shop,route})=>({email,role,coordinator,shop,route}))})),
      run(`INSERT INTO staff_imports(id,plant,imported_by,imported_at,records,logins)
        VALUES(?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM plant_names WHERE plant=? AND enabled=1 AND name=?) THEN ? ELSE 0 END,?)`,
        id,plant,admin,Date.now(),plant,location.name,records.length,logins),
      run(`INSERT INTO members(email,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor,approvers,password_hash,designation,joining_date,enroll_no,grade)
        SELECT value->>'email',value->>'name',value->>'code',?,value->>'department',value->>'role',1,
          value->>'coordinator',value->>'person',value->>'shop',value->>'route',NULL,
          value->>'designation', value->>'joining_date', value->>'enroll_no', value->>'grade' FROM json_each(?)`,
        plant,JSON.stringify(records))
    ]);
    return json({count:records.length,logins});
  }catch(error){
    if(/constraint/i.test(error.message))fail(409,'The plant or staff records changed. No rows were added. Preview again.');
    throw error;
  }finally{importProgress.delete(plant)}
}
