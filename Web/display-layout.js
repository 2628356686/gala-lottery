/* Shared layout model and renderer. Positions use a fixed design coordinate system. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.DisplayLayout=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const sizes={card:[360,300],wheel:[360,300]};
 const labels={name:'姓名',avatar:'头像',department:'部门',code:'工号',symbol:'简易符号'};
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const item=(type,x,y,w,h,font=26)=>({id:type,type,x,y,w,h,font,color:'#FFEDC5',bold:type==='name',align:'center',symbol:'✦',visible:true,round:true});
 function defaults(){return {
  showTag:false,
  card:{items:[item('avatar',144,48,72,72),item('name',10,128,340,62,46),item('department',10,194,340,30,30),item('code',10,225,340,28,28)]}
 };}
 function validate(config){
  if(!config||typeof config!=='object')throw new Error('展示设置格式不正确。');
  if(config.showTag===undefined){
   const key=globalThis.LotterySite?.legacyTagFlag;
   config.showTag=key ? config[key]===true : false;
  }
  if(typeof config.showTag!=='boolean')throw new Error('部门标识设置不正确。');
  for(const key of ['card']){const [width,height]=sizes[key];
   const items=config[key]?.items;if(!Array.isArray(items)||items.length>16)throw new Error('每种展示最多添加16个元素。');
   // Layouts saved before the full-card editor used a 360×220 canvas. Migrate
   // them once so the editor and the live cards share the same coordinate space.
   const legacy=items.some(p=>p.type==='avatar'&&p.y<=8)||items.some(p=>p.type==='name'&&p.y<=88);
   if(legacy) items.forEach(p=>{p.y+=40;});
   // The original department and employee-number defaults were too small on
   // the live cards. Upgrade only those old defaults so custom user sizes stay.
   items.forEach(p=>{
    if(p.type==='department'&&p.font===25)p.font=30;
    if(p.type==='code'&&p.font===23)p.font=28;
   });
   const ids=new Set();for(const p of items){
    if(!p||!Object.hasOwn(labels,p.type)||typeof p.id!=='string'||!/^[a-zA-Z0-9_-]{1,40}$/.test(p.id)||ids.has(p.id)||
     !['x','y','w','h','font'].every(k=>typeof p[k]==='number'&&Number.isFinite(p[k]))||p.x<0||p.y<0||p.w<12||p.h<12||p.x+p.w>width+.01||p.y+p.h>height+.01||p.font<8||p.font>100||
     !/^#[0-9a-fA-F]{6}$/.test(p.color)||typeof p.bold!=='boolean'||typeof p.visible!=='boolean'||typeof p.round!=='boolean'||!['left','center','right'].includes(p.align)||typeof p.symbol!=='string'||p.symbol.length>40)throw new Error('展示元素的位置、大小或样式不正确。');
    ids.add(p.id);
   }
  }return {showTag:config.showTag,card:config.card};
 }
 function departmentSuffix(specialSituation){
  const situation=String(specialSituation??'').trim();
  if(!situation)return '';
  if(situation===(globalThis.LotterySite?.tag||'外派组'))return globalThis.LotterySite?.suffix||'外派';
  if(situation==='出差'||situation==='请假')return situation;
  return '';
 }
 function department(person,config){
  const value=String(person?.department??'');
  if(!config?.showTag||!value)return value;
  const suffix=departmentSuffix(person?.specialSituation);
  return suffix?value+'-'+suffix:value;
 }
 function render(person,mode,config,editing=false,selected='',customSize=null){
  const [width,height]=customSize||sizes[mode];const items=(config||defaults()).card.items;
  return items.filter(p=>editing||p.visible).map(p=>{
   const style=`left:${p.x/width*100}%;top:${p.y/height*100}%;width:${p.w/width*100}%;height:${p.h/height*100}%;font-size:${p.font/width*100}cqw;color:${p.color};font-weight:${p.bold?700:400};justify-content:${{left:'flex-start',center:'center',right:'flex-end'}[p.align]};text-align:${p.align};`;
   const avatar=!editing&&typeof person.avatar==='string'&&person.avatar.length<=24000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(person.avatar);
   const value=p.type==='department'?department(person,config):person[p.type]||'';
   const content=p.type==='avatar'?`<img alt="" ${avatar?'src="'+person.avatar+'"':'hidden'} style="border-radius:${p.round?'50%':'6px'}"><span class="layout-avatar-fallback" ${avatar?'hidden':''} style="border-radius:${p.round?'50%':'6px'}">${editing?'<svg width="76%" height="76%" viewBox="0 0 48 48" fill="currentColor" aria-hidden="true"><circle cx="24" cy="15" r="9"/><path d="M6 42a18 16 0 0 1 36 0Z"/></svg>':esc(person.name?.slice(0,1)||'幸')}</span>`:esc(p.type==='symbol'?p.symbol:value);
   return `<div class="layout-element ${editing?'layout-editable':''} ${selected===p.id?'layout-selected':''} ${!p.visible?'layout-invisible':''}" data-layout-id="${esc(p.id)}" data-kind="${p.type}" style="${style}" aria-label="${labels[p.type]}">${content}${editing&&selected===p.id?'<span class="layout-resize" aria-label="拖动调整大小"></span>':''}</div>`;
  }).join('');
 }
 function person(person,mode,config){const [w,h]=sizes[mode];return `<div class="display-person" data-layout-mode="${mode}" style="aspect-ratio:${w}/${h};--layout-ratio:${w/h}"><div class="display-surface">${render(person,mode,config)}</div></div>`;}
 function update(element,person,config){element.querySelectorAll('[data-kind]').forEach(el=>{const type=el.dataset.kind;if(type==='symbol')return;if(type==='avatar'){const img=el.querySelector('img'),fallback=el.querySelector('.layout-avatar-fallback');img.hidden=!person.avatar;fallback.hidden=!!person.avatar;if(person.avatar)img.src=person.avatar;else fallback.textContent=person.name?.slice(0,1)||'幸';}else el.textContent=type==='department'?department(person,config):person[type]||'';});}
 return {sizes,labels,defaults,validate,department,render,person,update};
});
