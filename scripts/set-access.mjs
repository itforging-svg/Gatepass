// Receive two passwords over stdin, never as arguments. Preserve other policy fields.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {passwordHash} from './identity.mjs';
const path=process.argv[2];
if(!path)throw Error('Provide a protected policy path.');
const cfg=existsSync(path)?JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')):{};
const [admin,staff]=readFileSync(0,'utf8').split(/\r?\n/);
if(![admin,staff].every(v=>v&&v.trim().length>=6&&v.length<=128)||admin===staff)
  throw Error('Provide different administrator and staff passwords of 6 to 128 characters.');
cfg.superadmin=await passwordHash(admin);
cfg.starter=await passwordHash(staff);
writeFileSync(path,JSON.stringify(cfg,null,2)+'\n',{mode:0o600});
