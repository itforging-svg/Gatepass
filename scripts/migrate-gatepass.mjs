import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {connect,database} from './gatepass-db.mjs';
const path=join(process.env.LOCALAPPDATA,'GatePass','LocalPreview','preview.sqlite');
const local=new DatabaseSync(path,{readOnly:true});
const pool=await connect();
const dry=!process.argv.includes('--commit');
const tx=pool.transaction();
try{
  await tx.begin();
  const db=database(pool,tx);
  const check=await db.prepare("SELECT DB_NAME() AS db, COUNT(*) AS n FROM sys.objects WHERE is_ms_shipped=0 AND type IN ('U','V')").get();
  assert.ok(check.db==='Gatepass'&&check.n===0,'Destination must be empty');
  local.exec('BEGIN');
  const schema=readFileSync(new URL('./gatepass-schema.sql',import.meta.url),'utf8');
  for(const part of schema.split(/^GO\s*$/m))await tx.request().batch(part);
  for(const table of ['plant_names','admin_access','members','departments','passes','staff_imports','hrms_config','hrms_links','hrms_runs','authorization_rules','gate_accounts']){
    const cols=local.prepare('pragma table_info('+table+')').all();
    if(!cols.length&&['authorization_rules','gate_accounts'].includes(table))continue;
    const fields=cols.map(c=>'['+c.name+']').join(',');
    const spec=cols.map(c=>'['+c.name+'] '+(c.type==='INTEGER'?'bigint':'nvarchar(max)')).join(',');
    const rows=local.prepare('SELECT * FROM '+table).all();
    const identity=['passes','hrms_runs'].includes(table);
    if(rows.length){
      const mode=identity?'SET IDENTITY_INSERT dbo.'+table+' ':'';
      await tx.request().input('data',JSON.stringify(rows)).query((mode?mode+'ON;':'')+
        'INSERT dbo.'+table+' ('+fields+') SELECT '+fields+' FROM OPENJSON(@data) WITH ('+spec+');'+(mode?mode+'OFF;':''));
    }
    const actual=await db.prepare('SELECT '+fields+' FROM dbo.'+table).all();
    const canonical=list=>JSON.stringify(list.map(row=>JSON.stringify(row)).sort());
    if(canonical(rows)!==canonical(actual))throw Error('Comparison failed for '+table);
    console.log(table,rows.length,'verified');
  }
  if(dry)await (await import('../tests/sql-smoke.mjs')).smoke(db);
  if(dry)await tx.rollback();else await tx.commit();
  console.log(dry?'Dry run rolled back':'Migration committed');
} catch(e){await tx.rollback().catch(()=>{});throw e}
finally{local.close();await pool.close()}