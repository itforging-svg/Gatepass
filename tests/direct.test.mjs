import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {test} from 'node:test';
import {directServer,plantClients} from '../scripts/direct.mjs';
import {passwordHash} from '../scripts/identity.mjs';
import {fixture} from './fixture.mjs';

const lanIP='10.42.30.10',host=lanIP+':8080',origin='http://'+host;
const cfg={lanIP,allowLanHttp:true,plantNetworks:['10.42.0.0/24','172.16.1.3/32']};

test('Direct hosting only accepts explicit, aligned private networks',()=>{
  for(const bad of [null,[],{},'10.0.0.0/8',[''],['*'],['0.0.0.0/0'],['::1/128'],
    ['172.16.0.0/11'],['172.32.0.0/12'],['10.0.0.0/7'],['192.168.0.0/15'],
    ['10.0.0.1/24'],['192.168.2.1/33'],['10.0.0.0/8','127.0.0.1/32'],['10.0.0.0/08']])
    assert.throws(()=>plantClients(bad));
  const accept=plantClients(cfg.plantNetworks);
  for(const ip of [lanIP,'10.42.0.1','10.42.0.254','172.16.1.3'])assert.ok(accept(ip));
  for(const ip of [undefined,'127.0.0.1','::1','::ffff:10.42.0.3','10.42.30.9','172.16.1.4','10.42.1.1'])
    assert.equal(accept(ip),false);
});

test('Direct listener denies unlisted TCP peers and wrong hosts, serves login and authenticates staff and admin',async t=>{
  const f=fixture({starterEnabled:true});
  t.after(()=>f.db.close());
  await f.assign('ALPHA');
  const config={...cfg,superadmin:await passwordHash('demo-root'),starter:await passwordHash('demo-staff')};
  for(const invalid of [{lanIP:'0.0.0.0'},{allowLanHttp:'true'},{superadmin:null},{plantNetworks:[]}])
    assert.throws(()=>directServer(f.sql,{...config,...invalid}));
  const server=directServer(f.sql,config);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  function send(path,headers={},data){
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:server.address().port,agent:false,path,method:data?'POST':'GET',
        headers:{host,origin,'content-type':'application/json',...headers}},res=>{
          let body='';
          res.on('data',part=>body+=part);
          res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
        });
      req.on('error',reject);
      req.end(JSON.stringify(data));
    });
  }
  await assert.rejects(send('/api/login',{'x-forwarded-for':'10.42.0.7'}),{code:'ECONNRESET'});
  // Model the source address at the socket boundary, keeping the listener on loopback.
  server.prependListener('connection',socket=>Object.defineProperty(socket,'remoteAddress',{value:'10.42.0.7'}));
  for(const bad of ['127.0.0.1:8174','127.0.0.1:8080','other.local',lanIP])
    assert.equal((await send('/api/login',{host:bad})).status,403);
  assert.equal((await send('/api/local/superadmin',{origin:'http://other.local'},{})).status,403);
  for(const path of ['/login','/admin','/app.js'])assert.equal((await send(path)).status,200);
  const info=JSON.parse((await send('/api/login')).body);
  assert.equal(info.superadmin,true);
  assert.equal(info.owner,false);
  for(const [mode,endpoint,code,password] of [['admin','superadmin','cslsuperadmin','demo-root'],['staff','sign-in','ALPHA','demo-staff']]){
    const result=await send('/api/local/'+endpoint,{},{code,password});
    assert.equal(result.status,200);
    const cookie=result.headers['set-cookie'][0];
    assert.match(cookie,/^gatepass=.*HttpOnly; SameSite=Strict/);
    const session=await send('/api/session',{'x-gate-mode':mode,cookie:cookie.split(';')[0]});
    assert.equal(session.status,200);
  }
});
