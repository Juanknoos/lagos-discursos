const xmlEncoder = new TextEncoder();
const excelXml = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[char]);

const crcTable = Uint32Array.from({length: 256}, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte >>> 0;
});

function workbookZip(files) {
  const items = [];
  const entries = [];
  let position = 0;
  let directorySize = 0;
  for (const [name, contents] of Object.entries(files)) {
    const path = xmlEncoder.encode(name);
    const bytes = xmlEncoder.encode(contents);
    let checksum = 0xffffffff;
    for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 255];
    checksum = (checksum ^ 0xffffffff) >>> 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true); local.setUint16(4,20,true); local.setUint16(12,33,true);
    local.setUint32(14,checksum,true); local.setUint32(18,bytes.length,true); local.setUint32(22,bytes.length,true); local.setUint16(26,path.length,true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0,0x02014b50,true); entry.setUint16(4,20,true); entry.setUint16(6,20,true); entry.setUint16(14,33,true);
    entry.setUint32(16,checksum,true); entry.setUint32(20,bytes.length,true); entry.setUint32(24,bytes.length,true); entry.setUint16(28,path.length,true); entry.setUint32(42,position,true);
    items.push(local.buffer,path,bytes);
    entries.push(entry.buffer,path);
    position += 30 + path.length + bytes.length;
    directorySize += 46 + path.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,entries.length/2,true); end.setUint16(10,entries.length/2,true);
  end.setUint32(12,directorySize,true); end.setUint32(16,position,true);
  return new Blob([...items,...entries,end.buffer], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function createExcelWorkbook(sheets) {
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const names = Object.keys(sheets);
  const map = fn => names.map((name,index)=>fn(name,index+1)).join('');
  const files = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${map((_,index)=>`<Override PartName="/xl/worksheets/sheet${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${office}"><sheets>${map((name,index)=>`<sheet name="${excelXml(name)}" sheetId="${index}" r:id="rId${index}"/>`)}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRel}">${map((_,index)=>`<Relationship Id="rId${index}" Type="${office}/worksheet" Target="worksheets/sheet${index}.xml"/>`)}</Relationships>`,
  };
  names.forEach((name,index)=>{
    files[`xl/worksheets/sheet${index+1}.xml`] = `<worksheet xmlns="${spreadsheet}"><sheetData>${sheets[name].map((row,rowIndex)=>`<row r="${rowIndex+1}">${row.map((value,column)=>`<c r="${String.fromCharCode(65+column)}${rowIndex+1}" t="inlineStr"><is><t xml:space="preserve">${excelXml(value)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  return workbookZip(files);
}

async function exportLagos() {
  if (cloud.mode !== 'private' || cloud.busy) return;
  const generation = cloud.generation;
  cloud.busy = true;
  try {
    const latest = await loadCloudData();
    await refreshDirectory();
    if (generation !== cloud.generation) return;
    if (directory.error || !directory.records) throw new Error('No se pudo consultar el directorio para generar el archivo completo.');
    const rows = kind => [['Fecha','Hora','Orador','Congregación','Bosquejo','Título','Estado','Observaciones'], ...latest.records.filter(row=>row.kind===kind)
      .map(row=>[row.date,row.time,row.speaker,row.congregation,row.outline?outlineNumber(row.outline):'',row.title,labels[row.status],row.notes])];
    const book = createExcelWorkbook({
      LAGOS: rows('local'), OTRAS: rows('outgoing'),
      ARREGLOS: [['Congregación','Encargado','Teléfono','Horario original','Horarios registrados','Notas'], ...directory.records.arrangements.map(item=>[congregationName(item.congregation_id),item.contact_name,item.phone,item.raw_meeting_schedule,(item.schedule??[]).map(time=>`${weekdays[time.weekday-1]} ${time.time.slice(0,5)}`).join(', '),item.notes])],
      ORADORES: [['Orador','Congregación','Teléfono','Estado','Repertorio','Notas'], ...directory.records.speakers.map(item=>[item.name,congregationName(item.congregation_id),item.phone,item.active?'Activo':'Inactivo',(item.repertoire??[]).map(row=>outlineNumber(row.outline_number)).join(', '),item.notes])],
      CONGREGACIONES: [['Nombre','Ubicación','Notas'], ...directory.records.congregations.map(item=>[item.name,item.location,item.notes])],
      BOSQUEJOS: [['Número','Título','Estado','Presentaciones en Lagos','Última presentación'], ...summarize(latest).catalog.map(item=>[outlineNumber(item.number),item.title,labels[item.state],item.past.length,item.past[0]?.date])],
      EVENTOS: [['Fecha','Hora','Título','Tipo','Estado','Observaciones'], ...latest.records.filter(row=>row.kind==='event').map(row=>[row.date,row.time,row.title,eventKinds[row.event_kind],labels[row.status],row.notes])],
    });
    const download = document.createElement('a');
    download.href = URL.createObjectURL(book);
    download.download = `LAGOS_${today}.xlsx`;
    download.click();
    setTimeout(()=>URL.revokeObjectURL(download.href),30000);
    announce('Exportación de Excel preparada.');
  } catch (error) {
    if (generation === cloud.generation) announce(error.message);
  } finally {
    if (generation === cloud.generation) cloud.busy = false;
  }
}
