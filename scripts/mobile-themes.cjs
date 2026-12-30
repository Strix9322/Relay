const {app,BrowserWindow}=require('electron'),fs=require('fs');
app.setPath('userData',fs.mkdtempSync(require('os').tmpdir()+require('path').sep+'relay-colors-'));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{javascript:true}});
 const base=process.cwd()+'/src/renderer/';
 const html=fs.readFileSync(base+'index.html','utf8').replace(/<script[\s\S]*?<\/script>/g,'');
 const file=base+'.mobile-colors-'+process.pid+'.html';
 fs.writeFileSync(file,html);
 try{
 await win.loadFile(file);
 await win.webContents.insertCSS('*{transition:none!important;animation:none!important}');
 await win.webContents.executeJavaScript(`for(const sheet of document.styleSheets)for(const rule of sheet.cssRules)if(rule.selectorText?.includes('.composer:focus-within'))rule.selectorText=rule.selectorText.replaceAll('.composer:focus-within','.composer.test-focus')`);
 const palettes=await win.webContents.executeJavaScript(`Object.fromEntries(Array.from(document.querySelector('#app-theme').options, option=>{
 const name=option.value,r=document.documentElement;
 r.dataset.theme=name;
 r.toggleAttribute('data-light',['whiteout','dune','latte'].includes(name));
 r.toggleAttribute('data-palette',['mocha','tokyo','rosepine','nord','gruvbox','everforest','dracula'].includes(name));
 const css=getComputedStyle(r),ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
 const rgb=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return '#'+Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),v=>v.toString(16).padStart(2,'0')).join('')};
 const token=key=>rgb(css.getPropertyValue('--'+key).trim());
 const bg=getComputedStyle(document.querySelector('.workspace')).backgroundColor;
 const box=document.querySelector('.composer'), send=document.querySelector('#send-message');
 box.classList.remove('test-focus');
 const composer=rgb(getComputedStyle(box).backgroundColor),border=rgb(getComputedStyle(box).borderTopColor);
 box.classList.add('test-focus');
 const focus=rgb(getComputedStyle(box).borderTopColor);
 send.disabled=true;
 const disabled=rgb(getComputedStyle(send).backgroundColor),disabledInk=rgb(getComputedStyle(send).color);
 send.disabled=false;
 const sendBg=rgb(getComputedStyle(send).backgroundColor),sendInk=rgb(getComputedStyle(send).color);
 return [name,{composer,border,focus,disabled,disabledInk,sendBg,sendInk,name:option.text.split(' · ')[0],light:r.hasAttribute('data-light'),bg:bg==='rgba(0, 0, 0, 0)'?token('workspace-bg'):rgb(bg),surface:token('surface-1'),card:token('surface-2'),bubble:token('surface-3'),line:token('line-strong'),text:rgb(css.color),muted:token('text-muted'),accent:token('accent'),ink:token('accent-ink'),danger:token('danger'),success:token('success')}];
}))`);
 fs.writeFileSync('mobile/themes.json',JSON.stringify(palettes,null,2)+'\n');
 } finally {fs.unlinkSync(file);app.quit()}
});
