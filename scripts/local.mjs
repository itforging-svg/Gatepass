import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {previewDatabase} from './preview-db.mjs';
import {createGatepass} from './server.mjs';
import {plantMaster} from '../dist/server/index.js';

const previewFile=join(process.env.LOCALAPPDATA||'.','GatePass','preview-access.json');
if(existsSync(previewFile))process.env.GATEPASS_POLICY=previewFile;
const sql=previewDatabase();
for(const plant of plantMaster)sql.prepare('INSERT INTO plant_names(plant,name) VALUES(?,?)').run(plant.id,plant.name);
const origin='http://127.0.0.1:8174';
const server=createGatepass(sql,{origin,enableHrms:false});
server.listen(8174,'127.0.0.1',()=>console.log('Isolated GatePass preview · '+origin+'/login · discarded on restart'));
server.once('close',()=>sql.sqlite.close());
