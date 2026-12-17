import driver from 'mssql';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

function profilePassword(){
  return Buffer.from(execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference='Stop'
      $env:PSModulePath=Join-Path $PSHOME 'Modules'
      $p=Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'GatePass\\gatepass_user.dpapi') | ConvertTo-SecureString
      [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Net.NetworkCredential]::new('',$p).Password))`],
    {windowsHide:true,encoding:'utf8',stdio:['pipe','pipe','ignore']}),'base64').toString('utf8');
}

export async function connect({trustServerCertificate=false,lan=false,password=profilePassword()}={}){
  const pool=await new driver.ConnectionPool({
    server:lan===true?'10.42.0.20':'VM-CSLHR.CSL.COM',database:'Gatepass',user:'gatepass_user',password,
    options:{encrypt:true,trustServerCertificate:trustServerCertificate===true,appName:'Gatepass'},
    requestTimeout:60000
  }).connect();
  pool.on('error',()=>console.error('Gatepass SQL connection failed.'));
  return pool;
}

// Translate the fixed statements used by the shared worker. Values stay bound.
export function dialect(source){
  let i=0;
  let q=source.trim().replace(/\?/g,()=> '@p'+i++)
    .replaceAll(' || ',' + ').replaceAll(' COLLATE NOCASE','')
    .replace(/json_each\(COALESCE\(json_extract\(((?:worker\.)?route|auth_route),'\$\.any'\),\1\)\) WHERE value=/g,
      (_,field)=>`OPENJSON(COALESCE(JSON_QUERY(${field},'$.any'),${field})) WITH (address nvarchar(300) '$') WHERE address COLLATE DATABASE_DEFAULT=`)
    .replaceAll('json_each(','OPENJSON(')
    .replace(/json_insert\(history,'\$\[#\]',json\((@p\d+)\)\)/g,"JSON_MODIFY(history,'append $$',JSON_QUERY($1))")
    .replace(/r.route IS (@p\d+)/,'(r.route=$1 OR (r.route IS NULL AND $1 IS NULL))');
  if(q.endsWith(' RETURNING plant'))return `INSERT INTO plant_names(plant,name) OUTPUT inserted.plant
    SELECT GREATEST(COALESCE(MAX(plant),0),@p0)+1,@p1 FROM plant_names WITH(UPDLOCK,HOLDLOCK)
    HAVING COUNT(CASE WHEN name=@p2 THEN 1 END)=0`;
  if(q.includes("value->>"))q=q.replace(/value->>'(\w+)'/g,"JSON_VALUE(value,'$.$1')");
  if(/ LIMIT \d+$/.test(q))q=q.replace(/^SELECT /,'SELECT TOP '+q.split(' LIMIT ')[1]+' ').split(' LIMIT ')[0];
  if(q.includes(' ON CONFLICT(')||q.includes('\nON CONFLICT(')){
    const [insert,conflict]=q.split(/\s+ON CONFLICT/);
    const [,table,columns,body]=insert.match(/^INSERT INTO (\w+)\(([^)]+)\)\s*([\s\S]+)$/);
    const [,keys,action]=conflict.match(/^\(([^)]+)\) DO ([\s\S]+)$/);
    const cols=columns.split(',').map(x=>x.trim());
    const on=keys.split(',').map(k=>'dst.'+k+'=src.'+k).join(' AND ');
    const source=body.startsWith('VALUES')?body:'SELECT * FROM ('+body+') AS data('+cols.join(',')+')';
    let matched='';
    if(action!=='NOTHING'){
      const [set,condition]=action.slice('UPDATE SET '.length).replaceAll('excluded.','src.').replaceAll(table+'.','dst.').split(/ WHERE (?=@p)/);
      matched=' WHEN MATCHED '+(condition?'AND '+condition:'')+' THEN UPDATE SET '+set;
    }
    q='MERGE '+table+' WITH (HOLDLOCK) AS dst USING ('+source+') AS src('+cols.join(',')+') ON '+on+
      matched+' WHEN NOT MATCHED THEN INSERT ('+cols.join(',')+') VALUES ('+cols.map(c=>'src.'+c).join(',')+');';
  }
  return q;
}
export function database(pool,tx=null){
  const target=tx||pool;
  async function execute(query,values){
    const req=target.request();
    values.forEach((v,i)=>req.input('p'+i,typeof v==='number'?driver.BigInt:driver.NVarChar(driver.MAX),v));
    let r;
    try{r=await req.query(dialect(query))}
    catch(e){
      if(process.env.GATEPASS_SQL_TEST==='1')console.error(e.number,e.message,dialect(query).slice(0,120));
      if([2601,2627].includes(e.number))throw Error('UNIQUE constraint');
      throw e;
    }
    const rows=r.recordset||[];
    for(const row of rows)for(const k of Object.keys(row)){
      if(r.recordset.columns[k].type===driver.BigInt && row[k]!=null)row[k]=Number(row[k]);
    }
    return {rows,changes:r.rowsAffected[0]||0};
  }
  const api={
    prepare(query){
      let args=[];
      return {
        bind(...v){args=v;return this},
        async get(...v){return (await execute(query,v)).rows[0]},
        async first(){return (await execute(query,args)).rows[0]||null},
        async all(...v){const {rows}=await execute(query,v.length?v:args);return this.bound?{results:rows}:rows},
        async run(...v){const {changes}=await execute(query,v.length?v:args);return {changes,meta:{changes}}},
        query,values:()=>args
      };
    },
    async syncMembers(rows,now){
      await target.request().input('data',driver.NVarChar(driver.MAX),JSON.stringify(rows))
        .input('now',driver.BigInt,now).query(`
      SELECT * INTO #roster FROM OPENJSON(@data) WITH (
        email nvarchar(300),code nvarchar(80),name nvarchar(200),department nvarchar(120),plant int,
        designation nvarchar(200),joining_date nvarchar(32),enroll_no nvarchar(80),grade nvarchar(120),
        enabled int,[action] nvarchar(20),boss nvarchar(300),active int,person nvarchar(300),hash nvarchar(512));
      INSERT INTO members(email,employee_code,name,department,plant,designation,joining_date,enroll_no,grade,enabled,person_id,role,password_hash)
        SELECT email,code,name,department,plant,designation,joining_date,enroll_no,grade,1,person,'Employee',hash FROM #roster WHERE [action]='added';
      UPDATE m SET name=r.name,department=r.department,plant=r.plant,designation=r.designation,joining_date=r.joining_date,
        enroll_no=r.enroll_no,grade=r.grade,enabled=r.enabled,
        password_hash=CASE WHEN r.enabled=0 THEN NULL ELSE m.password_hash END
        FROM members m JOIN #roster r ON r.email=m.email WHERE r.[action] IN ('updated','disabled');
      MERGE hrms_links WITH(HOLDLOCK) AS dst USING #roster AS src ON dst.email=src.email
        WHEN MATCHED THEN UPDATE SET manager_email=src.boss,active=src.active,last_seen=@now
        WHEN NOT MATCHED THEN INSERT(email,manager_email,active,last_seen) VALUES(src.email,src.boss,src.active,@now);
      DROP TABLE #roster;`);
    },
    async transaction(fn){
      if(tx)return fn(api);
      const t=pool.transaction();
      await t.begin(driver.ISOLATION_LEVEL.SERIALIZABLE);
      try{const result=await fn(database(pool,t));await t.commit();return result}
      catch(error){await t.rollback().catch(()=>{});throw error}
    },
    batch(items){return api.transaction(async db=>{for(const item of items)await db.prepare(item.query).run(...item.values())})}
  };
  return api;
}
export function workerDb(sql){
  return {batch:sql.batch,transaction:fn=>sql.transaction(tx=>fn(workerDb(tx))),prepare(query){const s=sql.prepare(query);s.bound=true;return s}};
}
