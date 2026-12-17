import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';

test('only real sign-in and workspace modes are available',async()=>{
  const owner='owner@example.test';
  const get=(path,mode='staff')=>worker.fetch(new Request('https://example.test'+path,{headers:{
    'X-Gate-Mode':mode,'oai-authenticated-user-email':owner,'oai-authenticated-user-id':'owner'
  }}),{ACCESS_MANAGER_EMAIL:owner});
  assert.equal((await get('/test')).status,404);
  for(const path of ['/api/login','/api/session','/api/workers','/api/passes']){
    assert.equal((await get(path,'trial')).status,403);
  }
  for(const path of ['/login','/admin','/app.js','/access.js']){
    const response=await get(path);
    assert.equal(response.status,200);
    assert.doesNotMatch(await response.text(),/test the flow|switch test account|sample passes only|x-gate-trial|trialRole|trialAccounts/i);
  }
});
