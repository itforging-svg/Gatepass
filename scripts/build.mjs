import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const read=async path=>(await readFile(path,'utf8')).replace(/^\uFEFF/,'');
const assets={};
for(const name of ['index.html','style.css','access.js','app.js']) assets[name]=await read('src/'+name);
const logo=await readFile('src/company-logo.png','base64');
assets['index.html']=assets['index.html'].replaceAll('src="company-logo.png"','src="data:image/png;base64,'+logo+'"');
const license=await read('node_modules/fflate/LICENSE');
assets['app.js']+='\n;'+await read('node_modules/qrcode-generator/dist/qrcode.js')+'\n;'+await read('src/pass-qr.js');
assets['app.js']+='\n/*! fflate '+JSON.parse(await read('node_modules/fflate/package.json')).version+'\n'+license+'\n*/\n'+await read('node_modules/fflate/umd/index.js')
  +';\n'+await read('src/workbook.js')+'\n'+await read('src/bulk.js')+'\n'+await read('src/hrms.js');
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+await read('src/import.mjs')+'\n'+await read('src/security.mjs')+'\n'+await read('src/worker.mjs'));
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/drizzle',{recursive:true});
