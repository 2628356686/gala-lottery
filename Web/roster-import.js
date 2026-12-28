/* Reads embedded XLSX avatars by worksheet row, never by image filename/order. */
(function (root) {
  'use strict';
  const xml = bytes => {
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Excel 图片结构无法读取。');
    return doc;
  };
  const nodes = (doc, name) => Array.from(doc.getElementsByTagNameNS('*', name));
  const relationId = node => node?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
  function resolve(base, target) {
    const parts = (target.startsWith('/') ? target.slice(1) : base.slice(0,base.lastIndexOf('/')+1)+target).split('/'), out=[];
    for(const part of parts) { if(part==='..')out.pop();else if(part && part!=='.')out.push(part); }
    return out.join('/');
  }
  const relPath = path => path.slice(0,path.lastIndexOf('/')+1)+'_rels/'+path.slice(path.lastIndexOf('/')+1)+'.rels';
  function headerIndex(rows) {
    return rows.slice(0,30).findIndex(row => row.some(v=>['真实姓名','姓名','员工姓名','name'].includes(String(v??'').trim().toLowerCase())));
  }
  async function thumbnail(bytes) {
    if(bytes.length>8*1024*1024)throw new Error('单张头像过大，请缩小后重试。');
    const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    try {
      if(bitmap.width*bitmap.height>25000000)throw new Error('头像尺寸过大。');
      const canvas=document.createElement('canvas');canvas.width=96;canvas.height=96;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,96,96);
      const scale=Math.min(96/bitmap.width,96/bitmap.height);
      ctx.drawImage(bitmap,(96-bitmap.width*scale)/2,(96-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);
      return canvas.toDataURL('image/jpeg',.72);
    } finally {bitmap.close();}
  }
  async function read(book, XLSX) {
    const sheetName=book.SheetNames.includes('成员名单')?'成员名单':book.SheetNames[0];
    const rows=XLSX.utils.sheet_to_json(book.Sheets[sheetName],{header:1,raw:false,defval:'',blankrows:true,range:0});
    const index=headerIndex(rows), start=index<0?0:index;
    const files=book.files;
    const get=path=>files?.[path]?.content;
    let avatarCount=0;
    if(files && get('xl/workbook.xml')) {
      const relationships=base=>new Map(nodes(xml(get(relPath(base))),'Relationship').filter(r=>r.getAttribute('TargetMode')!=='External').map(r=>[r.getAttribute('Id'),resolve(base,r.getAttribute('Target'))]));
      const workbook=xml(get('xl/workbook.xml'));
      const sheetNode=nodes(workbook,'sheet').find(s=>s.getAttribute('name')===sheetName);
      const sheetPath=relationships('xl/workbook.xml').get(relationId(sheetNode));
      const sheetDoc=xml(get(sheetPath));const drawing=nodes(sheetDoc,'drawing')[0];
      if(drawing) {
        const drawingPath=relationships(sheetPath).get(relationId(drawing));
        const drawingDoc=xml(get(drawingPath)), rels=relationships(drawingPath);
        const header=rows[start];let avatarCol=header.findIndex(v=>['头像','avatar','照片'].includes(String(v).trim().toLowerCase()));
        if(avatarCol<0) {avatarCol=header.length;header.push('头像');}
        const seen=new Set();
        for(const anchor of Array.from(drawingDoc.documentElement.children)) {
          const from=Array.from(anchor.children).find(n=>n.localName==='from');
          const blip=nodes(anchor,'blip')[0];if(!from||!blip)continue;
          const row=Number(nodes(from,'row')[0]?.textContent), col=Number(nodes(from,'col')[0]?.textContent);
          if(row<=start || col!==avatarCol || !rows[row])continue;
          const rid=blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed');
          const path=rels.get(rid);if(!path||!get(path))continue;
          if(seen.has(row))throw new Error('同一成员行存在多张头像，请检查 Excel。');
          seen.add(row);rows[row][avatarCol]=await thumbnail(get(path));avatarCount++;
          if(avatarCount>10000)throw new Error('头像数量超过上限。');
        }
      }
    }
    return {rows:rows.slice(start).filter(r=>r.some(v=>String(v??'').trim())),avatarCount,sheetName};
  }
  root.RosterImport={read,headerIndex};
})(typeof globalThis!=='undefined'?globalThis:this);
