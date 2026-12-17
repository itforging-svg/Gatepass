import {connect,database} from './gatepass-db.mjs';
import {createGatepass,policy} from './server.mjs';

const config=policy();
const secret=process.env.GATEPASS_ENTRA_SECRET;
delete process.env.GATEPASS_ENTRA_SECRET;
const guid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
if(!config.superadmin&&(!secret||!guid.test(config.tenant)||!guid.test(config.client)||!/^c[1-9]\d?$/.test(config.context)||
  !Array.isArray(config.admins)||!config.admins.length||!config.admins.every(id=>guid.test(id))))
  throw Error('Configure GatePass administrator sign-in before starting.');
const sql=database(await connect());
await sql.prepare('SELECT COUNT(*) AS n FROM security_events CROSS JOIN gate_accounts WHERE 1=0').get();
const origin='https://gatepass.csl.com';
createGatepass(sql,{origin,secret,schedule:process.env.GATEPASS_SCHEDULER==='1'})
  .listen(8174,'127.0.0.1',()=>console.log('GatePass intranet ready.'));
