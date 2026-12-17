import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGatepass} from '../scripts/server.mjs';
import {fixture} from './fixture.mjs';

test('Non-loopback HTTP requires explicit opt-in, a private LAN IP and port 8080',t=>{
 const f=fixture();
 t.after(()=>f.db.close());
 const build=(origin,allowLanHttp)=>createGatepass(f.sql,{origin,allowLanHttp,enableHrms:false});
 const target='http://10.42.30.10:8080';
 for(const flag of [undefined,false,'true'])assert.throws(()=>build(target,flag),/HTTPS required/);
 for(const origin of ['http://10.42.30.10','http://172.32.0.1:8080','http://8.8.8.8:8080','http://gatepass.example:8080'])
   assert.throws(()=>build(origin,true),/HTTPS required/);
 build(target,true).close();
 build('https://10.42.30.10').close();
});
