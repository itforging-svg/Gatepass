import {join} from 'node:path';
import {connect,database} from './gatepass-db.mjs';
import {createGatepass,policy} from './server.mjs';

// The preview stays isolated. This launcher uses the real Gatepass database.
process.env.GATEPASS_POLICY=join(process.env.LOCALAPPDATA,'GatePass','sql-access.json');
const config=policy();
if(!config.superadmin)throw Error('Configure local SQL administrator access first.');
const trustServerCertificate=config.trustGatepassCertificate===true;
if(trustServerCertificate)console.warn('Gatepass SQL TLS enabled with certificate validation disabled for VM-CSLHR.CSL.COM only.');
const pool=await connect({trustServerCertificate});
try{
  const info=(await pool.request().query("SELECT DB_NAME() db, @@SERVERNAME host, COUNT(*) AS n FROM dbo.security_events CROSS JOIN dbo.gate_accounts WHERE 1=0")).recordset[0];
  if(info.db!=='Gatepass'||info.host.toUpperCase()!=='VM-CSLHR')throw Error('Unexpected database.');
  const server=createGatepass(database(pool),{origin:'http://127.0.0.1:8174',enableHrms:false});
  server.once('close',()=>pool.close());
  server.listen(8174,'127.0.0.1',()=>console.log('LIVE Gatepass database on VM-CSLHR · http://127.0.0.1:8174/admin'));
}catch(error){await pool.close();throw error}
