(function(root){
 'use strict';
 root.createDisplayEditor=function({getState,save,ask,notify}){
  const D=root.DisplayLayout,$=id=>document.getElementById(id),copy=x=>JSON.parse(JSON.stringify(x));
  const mode='card';
  const FULL_SIZE=[360,300];
  let draft,selected='',drag=null,dirty=false;
  const canvas=$('displayCanvas'),form=$('displayProperties');
  const sample={name:'示例姓名',department:'示例部门',code:'A-001'};
  const current=()=>draft[mode].items,chosen=()=>current().find(p=>p.id===selected);
  function status(){ $('displaySaveStatus').textContent=dirty?'有未保存的修改，请点击保存':'展示设置已保存'; }
  function constrain(p){const [w,h]=FULL_SIZE;p.w=Math.max(12,Math.min(w,p.w));p.h=Math.max(12,Math.min(h,p.h));p.x=Math.max(0,Math.min(w-p.w,p.x));p.y=Math.max(0,Math.min(h-p.h,p.y));p.font=Math.max(8,Math.min(100,p.font));}
  function render(properties=true){
   const [w,h]=FULL_SIZE;canvas.style.aspectRatio=w+'/'+h;
   canvas.innerHTML=D.render(sample,mode,draft,true,selected,FULL_SIZE);
   $('displayLayers').innerHTML=current().map(p=>'<button type="button" data-layer="'+p.id+'" class="'+(p.id===selected?'active':'')+'">'+D.labels[p.type]+(!p.visible?'（隐藏）':'')+'</button>').join('')||'<p>从左侧添加元素</p>';
   const p=chosen();form.hidden=!p;$('displaySelectionEmpty').hidden=!!p;
   $('display-show-tag').checked=Boolean(draft.showTag);
   if(p&&properties){for(const k of ['x','y','w','h','font','color','align','symbol'])$('display-'+k).value=p[k];for(const k of ['bold','visible','round'])$('display-'+k).checked=p[k];$('displaySymbolRow').hidden=p.type!=='symbol';$('displayRoundRow').hidden=p.type!=='avatar';$('displaySelectedLabel').textContent=D.labels[p.type];}
   status();
  }
  function add(type,x,y){
   if(!Object.hasOwn(D.labels,type))return;
   if(current().length>=16){notify('每种展示最多添加16个元素。');return;}
   const [w,h]=FULL_SIZE;const item={id:'item-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6),type,x:x??w*.2,y:y??h*.3,w:type==='avatar'?72:200,h:type==='avatar'?72:44,font:type==='name'?40:26,color:'#FFEDC5',bold:type==='name',align:'center',symbol:'✦',visible:true,round:true};
   constrain(item);current().push(item);selected=item.id;dirty=true;render();
  }
  $('displayPalette').addEventListener('click',e=>{const type=e.target.closest('[data-add]')?.dataset.add;if(type)add(type);});
  $('displayPalette').addEventListener('dragstart',e=>{const type=e.target.closest('[data-add]')?.dataset.add;if(type)e.dataTransfer.setData('text/plain',type);});
  canvas.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';});
  canvas.addEventListener('drop',e=>{e.preventDefault();const r=canvas.getBoundingClientRect(),[w,h]=FULL_SIZE;add(e.dataTransfer.getData('text/plain'),Math.round((e.clientX-r.left)/r.width*w),Math.round((e.clientY-r.top)/r.height*h));});
  canvas.addEventListener('pointerdown',e=>{
   const element=e.target.closest('[data-layout-id]');if(!element){selected='';render();return;}
   e.preventDefault();canvas.focus({preventScroll:true});selected=element.dataset.layoutId;const p=chosen(),r=canvas.getBoundingClientRect();
   drag={pointer:e.pointerId,startX:e.clientX,startY:e.clientY,original:copy(p),resize:!!e.target.closest('.layout-resize'),rect:r};canvas.setPointerCapture(e.pointerId);render();
  });
  canvas.addEventListener('pointermove',e=>{
   if(!drag||drag.pointer!==e.pointerId)return;
   const p=chosen(),[w,h]=FULL_SIZE,dx=(e.clientX-drag.startX)/drag.rect.width*w,dy=(e.clientY-drag.startY)/drag.rect.height*h;
   if(drag.resize){p.w=Math.min(w-p.x,Math.max(12,Math.round(drag.original.w+dx)));p.h=Math.min(h-p.y,Math.max(12,Math.round(drag.original.h+dy)));}
   else {p.x=Math.round(drag.original.x+dx);p.y=Math.round(drag.original.y+dy);}
   constrain(p);dirty=true;render();
  });
  const end=e=>{if(drag?.pointer===e.pointerId){drag=null;render();}};
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);canvas.addEventListener('lostpointercapture',()=>drag=null);
  canvas.addEventListener('keydown',e=>{
   const p=chosen();if(!p||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();
   const step=e.shiftKey?10:1;p.x+=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0;p.y+=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;constrain(p);dirty=true;render();
  });
  $('displayLayers').addEventListener('click',e=>{const button=e.target.closest('[data-layer]');if(button){selected=button.dataset.layer;render();}});
  form.addEventListener('input',e=>{
   const p=chosen(),key=e.target.dataset.property;if(!p||!key)return;
   const value=['x','y','w','h','font'].includes(key)?Number(e.target.value):['bold','visible','round'].includes(key)?e.target.checked:e.target.value;
   if(typeof value==='number'&&!Number.isFinite(value))return;p[key]=value;constrain(p);dirty=true;render(false);
  });
  $('display-show-tag').addEventListener('change',e=>{draft.showTag=e.target.checked;dirty=true;render(false);});
  $('displayRemove').addEventListener('click',()=>{draft[mode].items=current().filter(p=>p.id!==selected);selected=current()[0]?.id||'';dirty=true;render();});
  for(const [id,step]of [['displayForward',1],['displayBackward',-1]])$(id).addEventListener('click',()=>{const i=current().findIndex(p=>p.id===selected),j=i+step;if(i<0||j<0||j>=current().length)return;[current()[i],current()[j]]=[current()[j],current()[i]];dirty=true;render();});
  $('displayReset').addEventListener('click',async()=>{if(await ask({title:'恢复默认展示？',message:'将重置卡片和转盘中奖放大展示共用的排版，保存后应用。',confirmText:'恢复默认'})){draft=D.defaults();selected=current()[0]?.id||'';dirty=true;render();}});
  $('saveDisplay').addEventListener('click',()=>{try{D.validate(draft);if(save(copy(draft))){dirty=false;status();notify('展示设置已保存，已应用到卡片和转盘展示。');}}catch(e){notify(e.message);}});
  return {open(){if(!draft||!dirty){draft=copy(getState().display);selected=draft[mode].items[0]?.id||'';}render();},savedStateChanged(){if(!dirty)draft=null;}};
 };
})(window);
