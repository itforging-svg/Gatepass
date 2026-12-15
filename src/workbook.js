// Excel files are converted locally. The existing server validator handles both formats.
const employeeHeadings=['Employee Code','Employee Full Name','Branch Name','Department','Designation','Joining Date','Enroll No','Role'];
const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNS='http://schemas.openxmlformats.org/package/2006/relationships';

function downloadEmployeeWorkbook(plant){downloadWorkbook(plant,null)}
function downloadWorkbook(plant,register){
 const entries={};
 const add=(path,xml)=>entries[path]=fflate.strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+xml);
 add('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
   <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
   <Default Extension="xml" ContentType="application/xml"/>
   <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
   <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
   <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
 </Types>`);
 add('_rels/.rels',`<Relationships xmlns="${packageNS}"><Relationship Id="rId1" Type="${relNS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
 add('xl/workbook.xml',`<workbook xmlns="${sheetNS}" xmlns:r="${relNS}"><sheets><sheet name="${register?'Pass register':'Employees'}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
 add('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${packageNS}">
   <Relationship Id="rId1" Type="${relNS}/worksheet" Target="worksheets/sheet1.xml"/>
   <Relationship Id="rId2" Type="${relNS}/styles" Target="styles.xml"/>
 </Relationships>`);
 add('xl/styles.xml',`<styleSheet xmlns="${sheetNS}">
   <numFmts count="1"><numFmt numFmtId="164" formatCode="dd-mm-yyyy"/></numFmts>
   <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
   <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF18385E"/><bgColor indexed="64"/></patternFill></fill></fills>
   <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
   <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
   <cellXfs count="4">
    <xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0"/>
    <xf xfId="0" numFmtId="0" fontId="1" fillId="2" borderId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" horizontal="center"/></xf>
    <xf xfId="0" numFmtId="49" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
    <xf xfId="0" numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
   </cellXfs>
   <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
 </styleSheet>`);
 if(register){
   const widths=[18,16,40,32,22,32,18,28,17,25,25,25];
   const cells=register.map((row,i)=>'<row r="'+(i+1)+'"'+(i?'':' ht="27" customHeight="1"')+'>'+
     row.map((value,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" s="'+(i?2:1)+'" t="inlineStr"><is><t xml:space="preserve">'+
       esc(String(value??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,''))+'</t></is></c>').join('')+'</row>').join('');
   add('xl/worksheets/sheet1.xml',`<worksheet xmlns="${sheetNS}">
     <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
     <cols>${widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')}</cols>
     <sheetData>${cells}</sheetData><autoFilter ref="A1:L${register.length}"/></worksheet>`);
 }else{
 const columns=[22,32,Math.max(26,plant.name.length+6),26,28,20,18,22];
 const inline=(ref,text,style)=>'<c r="'+ref+'" s="'+style+'" t="inlineStr"><is><t>'+esc(text)+'</t></is></c>';
 add('xl/worksheets/sheet1.xml',`<worksheet xmlns="${sheetNS}">
   <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
   <sheetFormatPr defaultRowHeight="18"/>
   <cols>${columns.map((width,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1" style="'+(i===5?3:2)+'"/>').join('')}</cols>
   <sheetData>
     <row r="1" ht="27" customHeight="1">${employeeHeadings.map((h,i)=>inline('ABCDEFGH'[i]+'1',h,1)).join('')}</row>
     <row r="2">${inline('C2',plant.name,2)}${inline('H2','Employee',2)}</row>
   </sheetData>
   <autoFilter ref="A1:H501"/>
   <dataValidations count="1"><dataValidation type="list" allowBlank="0" showErrorMessage="1" errorTitle="Choose a role" error="Use the role dropdown." sqref="H2:H501"><formula1>"Employee,Coordinator,HOD,Gate,Worker"</formula1></dataValidation></dataValidations>
 </worksheet>`);
 }
 const url=URL.createObjectURL(new Blob([fflate.zipSync(entries)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 const a=document.createElement('a');a.href=url;a.download=register?'gate-pass-register-'+today()+'.xlsx':plant.code+'-employees.xlsx';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function rosterWorkbookXml(bytes){
 let files,size=0,count=0;
 try{
   files=fflate.unzipSync(bytes,{filter:entry=>{
     if(++count>512)throw Error();
     if(!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name))return false;
     size+=entry.originalSize;
     if(size>12*1024*1024)throw Error();
     return true;
   }});
 }catch{throw Error('Cannot open this workbook. Save a smaller, unprotected Excel workbook (.xlsx) and retry.')}
 return (name,optional=false)=>{
   const file=files['xl/'+name];
   if(!file&&optional)return null;
   if(!file)throw Error('Incomplete Excel workbook. Use the downloaded template.');
   const xml=fflate.strFromU8(file);
   if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Unsupported workbook content.');
   const doc=new DOMParser().parseFromString(xml,'application/xml');
   if(doc.querySelector('parsererror'))throw Error('Invalid Excel sheet. Save a new copy and retry.');
   return doc;
 };
}

function excelDate(serial,epoch1904){
 if(!Number.isFinite(serial)||serial<0||serial>=2958466||(!epoch1904&&serial<1))return 'invalid date';
 const days=Math.floor(serial);
 if(!epoch1904&&days===60)return 'invalid date';
 const epoch=epoch1904?Date.UTC(1904,0,1):Date.UTC(1899,11,days<60?31:30);
 return new Date(epoch+days*86400000).toISOString().split('T')[0];
}

function workbookToCsv(buffer){
 const xml=rosterWorkbookXml(new Uint8Array(buffer));
 const all=(root,tag)=>Array.from(root?.getElementsByTagNameNS('*',tag)||[]);
 const first=(root,tag)=>root?.getElementsByTagNameNS('*',tag)[0];
 const attr=(node,key)=>node?.getAttribute(key)||'';
 const workbook=xml('workbook.xml');
 const epoch1904=['true','1'].includes(attr(first(workbook,'workbookPr'),'date1904'));
 const sheet=all(workbook,'sheet').find(node=>['','visible'].includes(attr(node,'state')));
 const ref=sheet?.getAttributeNS(relNS,'id')||attr(sheet,'r:id');
 const relationship=all(xml('_rels/workbook.xml.rels'),'Relationship').find(node=>attr(node,'Id')===ref);
 const path=attr(relationship,'Target').replace(/^\/xl\//,'');
 if(!/^worksheets\/sheet\d+\.xml$/.test(path))throw Error('Put the employee list on the first visible worksheet.');
 const richText=node=>all(node,'t').filter(t=>t.parentNode.localName!=='rPh').map(t=>t.textContent).join('');
 const strings=all(xml('sharedStrings.xml',true),'si').map(richText);
 const styles=xml('styles.xml',true);
 const numbers=new Map(all(styles,'numFmt').map(n=>[attr(n,'numFmtId'),attr(n,'formatCode')]));
 const formats=all(first(styles,'cellXfs'),'xf').map(x=>numbers.get(attr(x,'numFmtId'))||'');
 const output=[];
 let header=null,records=0;
 for(const row of all(first(xml(path),'sheetData'),'row')){
   const values=[];
   const rowNo=Number(attr(row,'r'))||output.length+1;
   for(const cell of all(row,'c')){
     const address=attr(cell,'r');
     if(first(cell,'f'))throw Error('Paste values instead of formulas in cell '+address+'.');
     const raw=first(cell,'v')?.textContent||'';
     const type=attr(cell,'t');
     let value=type==='s'?strings[Number(raw)]:type==='inlineStr'?richText(cell):raw;
     if(type==='e'||value===undefined)throw Error('Correct the Excel error in cell '+address+'.');
     if(!value.trim())continue;
     const letters=address.match(/^[A-Z]+/)?.[0];
     if(!letters||letters.length!==1||letters>'K')throw Error('Unexpected data in '+address+'. Check the template columns.');
     const col=letters.charCodeAt(0)-65;
     const heading=header?.[col];
     if(heading==='joining date'){
       if(!type||type==='n')value=excelDate(Number(value),epoch1904);
       if(type==='d')value=value.split('T')[0];
     }else if(['employee code','employee id','enroll no'].includes(heading)&&(!type||type==='n')){
       const mask=formats[Number(attr(cell,'s'))]||'';
       if(/^0{2,40}$/.test(mask))value=value.padStart(mask.length,'0');
     }
     values[col]=value.replace(/[\r\n]+/g,' ').trim();
   }
   if(!values.length)continue;
   if(!Number.isSafeInteger(rowNo)||rowNo<1||rowNo>10000||rowNo<=output.length)
     throw Error('Remove extra blank rows and check the sheet row numbers.');
   if(!header)header=values.map(v=>v.toLowerCase().replace(/\s+/g,' '));
   else if(++records>500)throw Error('Upload up to 500 people at a time.');
   while(output.length<rowNo-1)output.push('');
   output.push(Array.from({length:Math.max(header.length,values.length)},(_,i)=>'"'+(values[i]||'').replaceAll('"','""')+'"').join(','));
 }
 return output.join('\r\n');
}