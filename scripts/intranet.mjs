import {connect,database} from './gatepass-db.mjs';
import {createGatepass,policy} from './server.mjs';
import {isIPv4} from 'node:net';

const config=policy();
const secret=process.env.GATEPASS_ENTRA_SECRET;
delete process.env.GATEPASS_ENTRA_SECRET;
const guid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
if(!config.superadmin&&(!secret||!guid.test(config.tenant)||!guid.test(config.client)||!/^c[1-9]\d?$/.test(config.context)||
  !Array.isArray(config.admins)||!config.admins.length||!config.admins.every(id=>guid.test(id))))
  throw Error('Configure GatePass administrator sign-in before starting.');
const trustServerCertificate=config.trustGatepassCertificate===true;
if(trustServerCertificate)console.warn('SQL TLS enabled without identity verification for VM-CSLHR.CSL.COM only.');
const lan=config.lanIP!==undefined;
if(lan&&(!isIPv4(config.lanIP)||!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(config.lanIP)))
  throw Error('Set lanIP to the private IPv4 address of this Gatepass server.');
const allowLanHttp=lan&&config.allowLanHttp===true;
if(allowLanHttp){
  if(!config.superadmin)throw Error('LAN HTTP requires local sign-in.');
  console.warn('LAN HTTP enabled. Browser traffic, passwords and sessions are unencrypted.');
}
const sql=database(await connect({trustServerCertificate,lan}));
await sql.prepare('SELECT COUNT(*) AS n FROM security_events CROSS JOIN gate_accounts WHERE 1=0').get();
const origin=allowLanHttp?'http://'+config.lanIP+':8080':lan?'https://'+config.lanIP:'https://gatepass.csl.com';
createGatepass(sql,{origin,secret,allowLanHttp,schedule:process.env.GATEPASS_SCHEDULER==='1'})
  .listen(8174,'127.0.0.1',()=>console.log('GatePass intranet ready.'));
