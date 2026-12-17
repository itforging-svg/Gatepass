// Dedicated Gatepass HTTP listener. No reverse proxy or forwarded client headers.
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {BlockList,isIPv4} from 'node:net';
import {join} from 'node:path';
import {connect,database} from './gatepass-db.mjs';
import {createGatepass} from './server.mjs';

const root=join(import.meta.dirname,'..');
const address='10.42.30.10',port=8080;
const origin='http://'+address+':'+port;

export function plantClients(networks){
  if(!Array.isArray(networks)||!networks.length)throw Error('Enter approved private IPv4 networks.');
  const allowed=new BlockList();
  allowed.addAddress(address); // Local installation and health checks.
  for(const cidr of networks){
    const match=typeof cidr==='string'&&/^([\d.]+)\/([1-9]\d?)$/.exec(cidr);
    if(!match||!isIPv4(match[1]))throw Error('Use IPv4 CIDR notation, e.g. 10.11.0.0/24.');
    const [,ip,prefix]=match,bits=Number(prefix);
    const [a,b]=ip.split('.').map(Number);
    const min=a===10?8:a===172&&b>=16&&b<=31?12:a===192&&b===168?16:33;
    const value=ip.split('.').reduce((n,octet)=>n*256+Number(octet),0);
    if(bits<min||bits>32||value%2**(32-bits)!==0)
      throw Error('Use an aligned private IPv4 network, or a single private IP with /32.');
    allowed.addSubnet(ip,bits);
  }
  return ip=>isIPv4(ip)&&allowed.check(ip);
}

export function directServer(sql,config){
  if(config.lanIP!==address||config.allowLanHttp!==true||!config.superadmin)
    throw Error('Configure local administration and the direct LAN address first.');
  const permitted=plantClients(config.plantNetworks);
  const server=createGatepass(sql,{origin,port:null,allowLanHttp:true,settings:()=>config});
  server.on('connection',socket=>{
    if(!permitted(socket.remoteAddress))socket.destroy();
  });
  return server;
}

// Machine DPAPI ciphertext is readable only by the task SID, SYSTEM and administrators.
// The child returns the secret through a private pipe, never the command line.
export function readSqlPassword(folder){
  const encoded=execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',SQL_READER],
    {cwd:folder,windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:15000,encoding:'utf8'});
  const password=Buffer.from(encoded,'base64').toString('utf8');
  if(!password)throw Error('Missing SQL credential.');
  return password;
}
const SQL_READER=[
  "$ErrorActionPreference='Stop'",
  "$env:PSModulePath=Join-Path $PSHOME 'Modules'",
  "Add-Type -AssemblyName System.Security",
  "$data=[IO.File]::ReadAllBytes((Join-Path $PWD 'sql.dpapi'))",
  "$plain=[Security.Cryptography.ProtectedData]::Unprotect($data,$null,'LocalMachine')",
  "[Convert]::ToBase64String($plain)"
].join('\n');

async function main(mode){
  let pool,stage=10;
  try{
    if(!['validate','check','run'].includes(mode))throw Error('Select validate, check or run.');
    const cfg=JSON.parse(readFileSync(join(root,'policy.json'),'utf8').replace(/^\uFEFF/,''));
    if(cfg.lanIP!==address||cfg.allowLanHttp!==true||typeof cfg.trustGatepassCertificate!=='boolean')
      throw Error('Invalid direct LAN settings.');
    plantClients(cfg.plantNetworks);
    if(mode==='validate')return;
    if(!cfg.superadmin)throw Error('Missing administrator configuration.');
    stage=11;
    const password=readSqlPassword(root);
    stage=12;
    pool=await connect({password,lan:true,trustServerCertificate:cfg.trustGatepassCertificate});
    stage=13;
    const result=await pool.request().query("SELECT DB_NAME() AS db, @@SERVERNAME AS host");
    const {db,host}=result.recordset[0];
    if(db!=='Gatepass'||host?.toUpperCase()!=='VM-CSLHR')throw Error('Unexpected SQL destination.');
    await pool.request().query('SELECT TOP (0) a.plant,r.enabled,g.enabled,p.auth_route FROM dbo.gate_accounts a CROSS JOIN dbo.authorization_rules r CROSS JOIN dbo.admin_access g CROSS JOIN dbo.routed_passes p CROSS JOIN dbo.security_events e');
    if(mode==='check')return await pool.close();
    stage=14;
    const server=directServer(database(pool),cfg);
    server.once('close',()=>pool.close());
    server.listen(port,address);
    await once(server,'listening');
    console.log('Gatepass ready at '+origin+'/login');
  }catch(error){
    if(pool)await pool.close().catch(()=>{});
    // Never emit driver errors, connection options or secrets to the task history.
    console.error(stage===10?error.message:'Gatepass startup failed at step '+stage+'. See DIRECT-SETUP.txt.');
    process.exitCode=stage;
  }
}
if(import.meta.main)await main(process.argv[2]);
