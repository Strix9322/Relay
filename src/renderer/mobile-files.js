// Handles are scoped to the currently displayed history. The phone never supplies paths.
const mobileFiles=(()=>{
 const keys=new WeakMap();
 const key=obj=>{
  if(!keys.has(obj))keys.set(obj,crypto.randomUUID());
  return keys.get(obj);
 };
 const VIDEO=/\.(?:mp4|m4v|mov|webm)$/i;
 // What a link of a reply may point at to get a card on the phone (folders and programs do not).
 const LINKED=/\.(?:png|jpe?g|gif|webp|svg|pdf|stl|obj|glb|gltf|3mf|csv|tsv|json|txt|md|html?|css|js|jsx|ts|tsx|py|sh|c|cpp|cjs|mjs|toml|cs|php|rb|swift|lua|vue|scss|sass|ini|ps1|bat|cmd|bash|hpp|h|cc|log|rs|go|java|kt|sql|ya?ml|xml|zip|docx?|xlsx?|pptx?|odt|ods|odp|rtf|mp3|wav|ogg|mp4|m4v|mov|webm)$/i;
 // Source files are only links in the text, as on the computer: a tap opens them, they get no card.
 const INLINE=/\.(?:json|txt|md|html?|css|js|jsx|ts|tsx|py|sh|c|cpp|cjs|mjs|toml|cs|php|rb|swift|lua|vue|scss|sass|ini|ps1|bat|cmd|bash|hpp|h|cc|log|rs|go|java|kt|sql|ya?ml|xml)$/i;
 // How much of a chat the phone is given; it asks for more ("Load earlier turns").
 const START=40,windows=new WeakMap();
 // The phone may be on another chat than the computer: that one is passed in.
 const historyOf=chat=>chat===currentConversation?currentHistory():((chat.mode==='chat'||!chat.mode&&chat.chatMessages?.length&&!chat.messages?.length)?chat.chatMessages:chat.messages)??[];
 const size=chat=>windows.get(chat)??START;
 const recent=(chat=currentConversation)=>historyOf(chat).slice(-size(chat));
 const showEarlier=(chat=currentConversation)=>windows.set(chat,Math.min(600,size(chat)+START));
 const forget=(chat=currentConversation)=>windows.delete(chat);
 const hasEarlier=(chat=currentConversation)=>size(chat)<600&&historyOf(chat).length>size(chat);
 const samePath=path=>String(path).replaceAll('\\','/').toLowerCase();
 // The files of a reply that are not on its saved lists: attached videos and whatever the text links to, as the chat on
 // the computer shows them. The same objects for the same paths, so their handles stay.
 const linkedSources=new Map();
 function linked(message){
  if(message.role!=='assistant')return [];
  const found=new Map();
  const add=(path,name)=>{
   if(typeof path!=='string'||!LINKED.test(path)||found.has(samePath(path)))return;
   let source=linkedSources.get(samePath(path));
   if(!source)linkedSources.set(samePath(path),source={path,name:name||path.split(/[\\/]/).pop()});
   found.set(samePath(path),source);
  };
  for(const video of message.videos||[])add(video.path,video.name);
  const root=document.getElementById('workspace-root')?.dataset.root||undefined;
  for(const link of String(message.content||'').matchAll(/\]\(\s*(?:<([^>\n]+)>|([^\s)]+))/g)){
   const path=relayLinkNames.fileTarget(link[1]||link[2],root);
   if(path)add(relayLinkNames.splitLine(path).path);
  }
  return [...found.values()];
 }
 // Pictures the user attached on the computer (kept in the image store, with the file names they had): the phone loads
 // them like any other picture, instead of showing only their names. The same objects every time, so their handles stay.
 const userImageSources=new WeakMap();
 function userImages(message){
  if(message.role!=='user'||!Array.isArray(message.imageIds)||!message.imageIds.length)return [];
  let sources=userImageSources.get(message);
  if(!sources){
   const names=(message.attachedFiles||[]).filter(f=>f&&!f.path&&!f.savedPath&&/\.(png|jpe?g|gif|webp)$/i.test(f.name||'')).map(f=>f.name);
   sources=message.imageIds.map((id,i)=>({id,name:names[i]||('Image '+(i+1)+'.png'),...(typeof message.images?.[i]==='string'&&{data:message.images[i]})}));
   userImageSources.set(message,sources);
  }
  return sources.map(source=>({source,image:true}));
 }
 function list(message){
  const files=[];
  for(const image of [...(message.generatedImages||[]),...(message.thumbnails||[])]) files.push({source:image,image:true});
  files.push(...userImages(message));
  for(const source of [...(message.files||[]),...(message.officeDocs||[]),...(message.attachedFiles||[])]){
    const path=source.savedPath||source.path;
    if(path)files.push({source,path,video:message.role==='assistant'&&VIDEO.test(path)});
  }
  // A linked file that is already listed (a relative path names the same file) is not shown twice.
  const listed=files.filter(f=>f.path).map(f=>samePath(f.path));
  for(const source of linked(message)){
    const full=samePath(source.path);
    if(!listed.some(path=>full===path||full.endsWith('/'+path)))files.push({source,path:source.path,video:VIDEO.test(source.path),inline:INLINE.test(source.path)});
  }
  return files.map(({source,path,image,video,inline})=>{
   const name=String(source.name||path?.split(/[\\/]/).pop()||'Image.'+(source.mime?.split('/')[1]||'png'));
   return {id:key(source),name,image:!!image||/\.(png|jpe?g|gif|webp)$/i.test(name),video:!!video,inline:!!inline,path,source};
  });
 }
 // A frame of the video and its shape, for the player on the phone before the file is there.
 const posters=new Map();
 function poster(path){
  if(!posters.has(path))posters.set(path,(async()=>{
   const player=document.createElement('video');
   player.crossOrigin='anonymous';
   player.muted=true;
   player.preload='auto';
   const wait=event=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error()),10000);
    player.addEventListener(event,()=>{clearTimeout(timer);resolve();},{once:true});
    player.addEventListener('error',()=>{clearTimeout(timer);reject(Error());},{once:true});
   });
   try{
    const loaded=wait('loadeddata');
    player.src=await window.relayViewer.media(path);
    await loaded;
    // The very first frame of many videos is black.
    const seeked=wait('seeked');
    player.currentTime=Math.min(1,(player.duration||0)/3);
    await seeked;
    const canvas=document.createElement('canvas'),scale=Math.min(1,640/Math.max(player.videoWidth,player.videoHeight));
    canvas.width=Math.max(1,Math.round(player.videoWidth*scale));
    canvas.height=Math.max(1,Math.round(player.videoHeight*scale));
    canvas.getContext('2d').drawImage(player,0,0,canvas.width,canvas.height);
    return {thumb:canvas.toDataURL('image/webp',.7),ratio:canvas.width/canvas.height,duration:Math.round(player.duration)||0};
   }finally{player.removeAttribute('src');player.load();}
  })().catch(error=>{posters.delete(path);throw error;}));
  return posters.get(path);
 }
 let cached,release;
 async function read(id,offset,thumb,chat){
  const item=recent(chat).filter(m=>!m.silent&&!m.compact).flatMap(list).find(f=>f.id===id);
  if(!item||thumb&&!item.image&&!item.video)throw Error();
  if(thumb&&item.video)return {id,...await poster(item.path)};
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
 // The files the text links to, for a tap on the link.
 const links=message=>{
  const paths=linked(message).map(source=>samePath(source.path));
  return paths.length?list(message).filter(f=>f.path&&paths.some(path=>path===samePath(f.path)||path.endsWith('/'+samePath(f.path)))).map(f=>({id:f.id,name:f.name,path:samePath(f.path)})):[];
 };
 return {key,read,historyOf,recent,showEarlier,forget,hasEarlier,links,cards:message=>list(message).filter(f=>!f.inline).map(({id,name,image,video,source})=>({id,name,image,...(video&&{video}),...(Number.isFinite(source?.size)?{size:source.size}:{})}))};
})();
