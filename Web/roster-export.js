(function(root) {
  'use strict';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relationships = body => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
  const relation = (id,type,target) => `<Relationship Id="rId${id}" Type="${office}/${type}" Target="${target}"/>`;

  async function picture(url) {
    if (url.startsWith('data:image/webp;')) {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      canvas.getContext('2d').drawImage(image,0,0,96,96);
      url = canvas.toDataURL('image/png');
    }
    return { ext:url.startsWith('data:image/png;') ? 'png' : 'jpeg',
      bytes:Uint8Array.from(atob(url.split(',')[1]), ch => ch.charCodeAt(0)) };
  }

  async function workbook(people, X) {
    if (!people.length) throw new Error('尚未导入参与名单。');
    if (!X?.CFB) throw new Error('Excel 组件缺失，请保留整个程序文件夹。');
    const rows = people.map((p,i) => [i+1,'',p.name,p.department || '',p.code || '',p.specialSituation || '']);
    const sheet = X.utils.aoa_to_sheet([['序号','头像','姓名','部门','工号','特殊情况'], ...rows]);
    sheet['!cols'] = [8,12,22,28,20,38].map(wch => ({wch}));
    sheet['!rows'] = [{hpt:24}, ...people.map(p => ({hpt:p.avatar ? 48 : 22}))];
    sheet['!autofilter'] = {ref:sheet['!ref']};
    const book = X.utils.book_new();
    X.utils.book_append_sheet(book,sheet,'成员名单');
    const data = X.write(book,{type:'array',bookType:'xlsx'});
    if (!people.some(p=>p.avatar)) return data;

    // SheetJS writes cells. Add native drawing parts anchored to each member's row.
    const zip = X.CFB.read(new Uint8Array(data),{type:'buffer'});
    const add = (path,xml) => X.CFB.utils.cfb_add(zip,path,new TextEncoder().encode(xml),{unsafe:true});
    const insert = (path,end,body) => {
      const entry = X.CFB.find(zip,'/'+path);
      const xml = new TextDecoder().decode(entry.content);
      if (!xml.includes(end)) throw new Error('Excel 结构异常，无法嵌入头像。');
      entry.content = new TextEncoder().encode(xml.replace(end,body+end));
      entry.size = entry.content.length;
    };
    const images = [], anchors = [];
    for (const [i,p] of people.entries()) {
      if (!p.avatar) continue;
      const {ext,bytes} = await picture(p.avatar);
      const id = i+1, file = 'avatar'+id+'.'+ext;
      X.CFB.utils.cfb_add(zip,'xl/media/'+file,bytes,{unsafe:true});
      images.push(relation(id,'image','../media/'+file));
      anchors.push(`<xdr:oneCellAnchor>
        <xdr:from><xdr:col>1</xdr:col><xdr:colOff>95250</xdr:colOff><xdr:row>${id}</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from>
        <xdr:ext cx="533400" cy="533400"/>
        <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="Avatar ${id}"/><xdr:cNvPicPr/></xdr:nvPicPr>
        <xdr:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
        <xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>
        <xdr:clientData/></xdr:oneCellAnchor>`);
    }
    add('xl/drawings/drawing1.xml',`<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${office}">${anchors.join('')}</xdr:wsDr>`);
    add('xl/drawings/_rels/drawing1.xml.rels',relationships(images.join('')));
    add('xl/worksheets/_rels/sheet1.xml.rels',relationships(relation(1,'drawing','../drawings/drawing1.xml')));
    insert('xl/worksheets/sheet1.xml','</worksheet>',`<drawing xmlns:r="${office}" r:id="rId1"/>`);
    insert('[Content_Types].xml','</Types>','<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>');
    return X.CFB.write(zip,{type:'buffer',fileType:'zip'});
  }
  root.RosterExport = {workbook};
})(globalThis);
