// Handles are scoped to the currently displayed history. The phone never supplies paths.
const mobileFiles=(()=>{
 const keys=new WeakMap();
 const key=obj=>{
  if(!keys.has(obj))keys.set(obj,crypto.randomUUID());
  return keys.get(obj);
 };
 const LINK_EXT=/\.(?:png|jpe?g|gif|webp|svg|pdf|stl|obj|glb|gltf|3mf|csv|tsv|json|txt|md|html|css|js|jsx|ts|tsx|py|sh|c|cpp|rs|go|java|kt|sql|ya?ml|xml|zip|docx?|xlsx?|pptx?|mp3|wav|mp4)$/i;
 const pathHandles=new Map();
 const pathKey=p=>{
  if(!pathHandles.has(p))pathHandles.set(p,crypto.randomUUID());
  return pathHandles.get(p);
 };
 function linkedFiles(message){
  if(message.role!=='assistant'||typeof message.content!=='string')return [];
  const out=[], seen=new Set();
  for(const m of message.content.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)){
    let target=m[1].replace(/^<|>$/g,'');
    if(/^(?:https?:|mailto:|data:|#)/i.test(target))continue;
    if(target.startsWith('file://'))target=decodeURIComponent(target.slice(7));
    target=target.split(/[?#]/)[0];
    if(!LINK_EXT.test(target)||seen.has(target))continue;
    seen.add(target);
    const name=target.split(/[\\/]/).pop()||target;
    out.push({id:pathKey(target),name,image:/\.(?:png|jpe?g|gif|webp)$/i.test(name),path:target,source:{name}});
  }
  return out;
 }
 function list(message){
  const files=[];
  const seenPaths=new Set();
  const seenNames=new Set();
  const hasGenerated=Array.isArray(message.generatedImages)&&message.generatedImages.length>0;
  for(const image of [...(message.generatedImages||[]),...(message.thumbnails||[])]) files.push({source:image,image:true});
  for(const source of [...(message.files||[]),...(message.officeDocs||[]),...(message.attachedFiles||[])]){
    const path=source.savedPath||source.path;
    if(path){seenPaths.add(path);files.push({source,path});}
  }
  const base=files.map(({source,path,image})=>{
   const name=String(source.name||path?.split(/[\\/]/).pop()||'Image.'+(source.mime?.split('/')[1]||'png'));
   seenNames.add(name.toLowerCase());
   return {id:key(source),name,image:!!image||/\.(png|jpe?g|gif|webp)$/i.test(name),path,source};
  });
  for(const extra of linkedFiles(message)){
    if(hasGenerated&&extra.image)continue;
    if(!seenPaths.has(extra.path)&&!seenNames.has(extra.name.toLowerCase())){
      seenPaths.add(extra.path);
      seenNames.add(extra.name.toLowerCase());
      base.push(extra);
    }
  }
  return base;
 }
 let cached,release;
 async function read(id,offset,thumb){
  const item=currentHistory().slice(-40).filter(m=>!m.silent&&!m.compact).flatMap(list).find(f=>f.id===id);
  if(!item||thumb&&!item.image)throw Error();
  const root=currentProject();
  let bytes;
  const path=item.path||item.source?.savedPath||item.source?.path;
  if(!thumb&&offset&&cached?.id===id&&cached.root===root)bytes=cached.bytes;
  else if(path)bytes=(await window.relayViewer.read(path)).bytes;
  else{
   await imageSaveQueue;
   const raw=item.source.data||item.source.src||item.source.url||(item.source.id?await readHistoryImage(await openImageDatabase(),item.source.id):null);
   if(!raw)throw Error();
   const b64=typeof raw==='string'&&raw.startsWith('data:')?raw.slice(raw.indexOf(',')+1):raw;
   bytes=Uint8Array.fromBase64(b64);
  }
  if(thumb){
    const bitmap=await createImageBitmap(new Blob([bytes]));
    const canvas=document.createElement('canvas'), scale=Math.min(1,640/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    bitmap.close();
    return {id,thumb:canvas.toDataURL('image/webp',.78),ratio:canvas.width/canvas.height};
  }
  if(offset>bytes.length||bytes.length>60*1024*1024)throw Error();
  const part=bytes.subarray(offset,offset+192*1024);
  clearTimeout(release);
  cached=offset+part.length<bytes.length?{id,root,bytes}:null;
  release=setTimeout(()=>{cached=null;},30000);
  return {id,offset,data:part.toBase64(),size:bytes.length};
 }
 return {key,read,cards:message=>list(message).map(({id,name,image,source})=>({id,name,image,...(Number.isFinite(source?.size)?{size:source.size}:{})}))};
})();
