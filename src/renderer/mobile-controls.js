// Expose only ordinary settings, never credential inputs or arbitrary DOM actions.
const mobileControls = (() => {
  const byId = id => document.getElementById(id);
  const fields = () => [...Object.values(settingsControls), thinkingLevel, browserEngine, browserHistory, imageGeneratorSelect, micSelect,
    ...['user','start','save','download'].map(vmField)].filter(Boolean);
  const sections=()=>Array.from(settingsDialog.querySelectorAll('button[data-section]'));
  const choices = field => Array.from(field.options || []).filter(o=>!o.disabled).map(o=>({value:o.value,label:o.querySelector('.option-name')?.textContent || o.textContent}));
  const vmKeys={'settings-vm-user':'user','settings-vm-start':'startMode','settings-vm-save':'saveOnExit','settings-vm-download':'allowDownload'};
  function describe(field, config) {
    const row=field.closest('.setting-row');
    const toggle=field.type==='checkbox';
    const item={key:field.id,label:row?.querySelector('span')?.firstChild?.textContent?.trim() || 'Project instructions',
      note:row?.querySelector('small')?.textContent,disabled:field.disabled,
      value:toggle?field.checked:field.value};
    if(field.options)item.choices=choices(field);
    if(field.maxLength>0)item.limit=field.maxLength;
    if(field===browserEngine)item.value=localStorage.getItem('relay-browser-search-engine')||'google';
    if(field===browserHistory)item.value=localStorage.getItem('relay-browser-history-enabled')!=='false';
    if(Object.hasOwn(vmKeys,field.id)){
      item.disabled=!config;
      item.value=config?.[vmKeys[field.id]]??(toggle?field.id==='settings-vm-save':field.options?'headless':'');
    }
    return item;
  }
  let cachedVmConfig = null;
  async function settings(refresh){
    if(refresh) await Promise.allSettled([renderImageGenerators(),renderMicrophones()]);
    const vmStatus = window.relayVm?.status?.().catch(()=>null);
    const resolved = vmStatus
      ? await (refresh ? vmStatus : Promise.race([vmStatus, new Promise(r => setTimeout(() => r(null), 350))]))
      : null;
    if (resolved?.config) cachedVmConfig = resolved.config;
    const config = resolved?.config ?? cachedVmConfig;
    return sections().map(button=>{
      const key=button.dataset.section;
      const items=fields().filter(f=>f.closest('.settings-section')?.dataset.section===key).map(f=>describe(f,config));
      let info=[];
      if(key==='shortcuts')info=Array.from(settingsDialog.querySelectorAll('dt'),dt=>dt.textContent+'  ·  '+dt.nextElementSibling.textContent);
      if(key==='providers') info=Object.entries(providerInfo).map(([id,p])=>p.name+' · '+(withLocal(connectedProviders).includes(id)?'Connected':'Not connected'));
      if(key==='memory')info=[savedNotes.length+' saved notes'];
      if(key==='skills'){
        const skills=window.relaySkills?.list()||[];
        info=[skills.length+' custom skills'];
        for(const s of skills)items.push({key:'skill:'+s.id,label:s.name,value:!!s.enabled});
      }
      if(key==='ollama')info=catalogs.get('local')||[];
      if(key==='projects')info=[byId('workspace-picker-name').textContent];
      return {key,title:button.textContent.trim(),items,info};
    });
  }
  function change(field,value){
    if(!field||field.disabled)throw Error();
    if(field.type==='checkbox'){
      if(typeof value!=='boolean')throw Error();
      field.checked=value;
    }else{
      if(typeof value!=='string'||(field.options&&!choices(field).some(o=>o.value===value))||(field.maxLength>0&&value.length>field.maxLength))throw Error();
      field.value=value;
    }
    field.dispatchEvent(new Event('change',{bubbles:true}));
  }
  async function configure(key,value){
    if(key.startsWith('skill:')&&typeof value==='boolean'&&window.relaySkills.list().some(s=>'skill:'+s.id===key))
      return window.relaySkills.toggle(key.slice(6),value);
    const field=fields().find(f=>f.id===key);
    if(!field)throw Error();
    if(Object.hasOwn(vmKeys,key)){
      const {config}=await window.relayVm.status();
      const item=describe(field,config);
      if(!config||typeof value!==typeof item.value||item.choices&&!item.choices.some(c=>c.value===value))throw Error();
      const {user,startMode,allowDownload,saveOnExit}=config;
      await window.relayVm.config({user,startMode,allowDownload,saveOnExit,[vmKeys[key]]:value});
      return;
    }
    change(field,value);
  }
  function options(){
    const items=[];
    if(!thinkingLevel.disabled && reasoningLevels.length)items.push({key:'reasoning',label:'Reasoning',value:thinkingLevel.value,choices:choices(thinkingLevel)});
    if(supportsFast())items.push({key:'codex-fast',label:'Fast',note:'Faster answers · higher usage',value:fastEnabled()});
    if(supportsUltracode())items.push({key:'claude-ultracode',label:'Ultracode',note:'Multi-agent workflows · higher usage',value:ultracodeEnabled()});
    if(composer.dataset.mode==='code')items.push({key:'access',label:'Access',value:agentMode.value,choices:choices(agentMode)});
    for(const key of ['code-web','lazy-tools'])items.push({...describe(settingsControls[key]),note:undefined});
    return items;
  }
  function option(key,value){
    if(!options().some(o=>o.key===key))throw Error();
    if(key==='access'){
      change(agentMode,value);
      currentConversation.codeMode=value;
      void saveConversations();
    }else change(key==='reasoning'?thinkingLevel:settingsControls[key],value);
  }
  // The options of a chat that is open on the phone only: they belong to that chat, so picking one changes nothing on the computer.
  const levelsByModel=new Map();
  function optionsFor(view,changed){
    const key=view.provider+':'+view.model;
    if(view.model&&!levelsByModel.has(key)){
      levelsByModel.set(key,[]);
      void levelsOf(view.provider,view.model).then(levels=>{levelsByModel.set(key,levels);if(levels.length)changed?.();}).catch(()=>levelsByModel.delete(key));
    }
    const items=[],levels=levelsByModel.get(key)??[];
    if(levels.length)items.push({key:'reasoning',label:'Reasoning',value:startLevel(levels,view.model,effortFor(view.provider,view.model,view.chat)),
      choices:levels.map(value=>({value,label:thinkingLabels[value]??value}))});
    if(view.scope!=='chat')items.push({key:'access',label:'Access',value:view.codeMode,choices:choices(agentMode)});
    return items;
  }
  function optionFor(view,name,value){
    const item=optionsFor(view).find(o=>o.key===name);
    if(!item?.choices.some(c=>c.value===value))throw Error();
    if(name==='access')view.chat.codeMode=value;
    else (view.chat.effort??={})[view.provider+':'+view.model]=value;
  }
  const roots=new Map();
  function rootId(path){
    if(!roots.has(path))roots.set(path,crypto.randomUUID());
    return roots.get(path);
  }
  async function folders(){
    return (await window.relayWorkspace.known()).map(f=>({key:rootId(f.path),name:f.name,selected:f.path===currentProject()&&composer.dataset.mode==='code'}));
  }
  async function folder(key,owner){
    const target=(await window.relayWorkspace.known()).find(f=>rootId(f.path)===key);
    if(!target||owner!==currentConversation||activeTurn||await window.relayEditor?.confirmWorkspaceChange?.()===false)throw Error();
    await window.relayWorkspace.use(target.path);
    if(owner===currentConversation&&composer.dataset.mode!=='code')window.relaySwitchMode?.('code');
  }
  function state(){
    const ring=byId('limit-ring');
    const lb=byId('limit-banner');
    const resumeBtn=lb?.querySelector('.auto-resume');
    const limit=lb&&!lb.hidden?{
      key:(lb.dataset.kind||'limit')+':'+(lb.querySelector('.limit-banner-text small')?.textContent||''),
      kind:lb.dataset.kind||'limit',
      title:lb.querySelector('.limit-banner-text strong')?.textContent||'Limit reached',
      detail:lb.querySelector('.limit-banner-text small')?.textContent||'',
      autoResume:resumeBtn?.getAttribute('aria-pressed')==='true',
      hasAutoResume:Boolean(resumeBtn),
    }:null;
    const stats=turnStats.hidden?[]:Array.from(turnStats.querySelectorAll('.stat'),el=>el.textContent);
    const greeting=typeof greetingText==='function'?greetingText():'';
    const providerLimits=typeof ringInfo!=='undefined'&&ringInfo?.info?{
      provider:ringInfo.provider,
      name:providerInfo?.[ringInfo.provider]?.name||ringInfo.provider,
      logo:providerInfo?.[ringInfo.provider]?.logo?.split('logos/').pop(),
      mono:!!providerInfo?.[ringInfo.provider]?.mono,
      windows:(ringInfo.info.windows||[]).map(w=>({
        label:w.group?w.group+' · '+w.label:w.label,
        left:Number.isFinite(w.usedPercent)?Math.max(0,Math.min(100,Math.round(100-w.usedPercent))):null,
        valueText:w.valueText||'',
        reset:[typeof resetClock==='function'?resetClock(w.resetsAt):'',typeof untilText==='function'&&untilText(w.resetsAt)?'('+untilText(w.resetsAt).replace(/^resets\s+/i,'')+')':''].filter(Boolean).join(' '),
      })),
      note:ringInfo.info.note||'',
    }:null;
    return {options:options(),folder:byId('workspace-picker-name').textContent,
      stats,limit,greeting,providerLimits,
      quota:ring.hidden?null:{left:parseFloat(ring.style.getPropertyValue('--used')),label:ring.title}};
  }
  return {state,options,option,optionsFor,optionFor,folders,folder,settings,configure,root:()=>rootId(currentProject()),
    autoResume:()=>byId('limit-banner')?.querySelector('.auto-resume')?.click(),
    open:key=>{if(!sections().some(b=>b.dataset.section===key))throw Error();openSettings(key);}};
})();
