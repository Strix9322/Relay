import katex from 'katex';
import {Marked} from 'marked';
// Never feed raw Markdown HTML, links or images to the embedded document.
const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const parser=new Marked({renderer:{
 html({text}){return escape(text);},
 link({tokens}){return this.parser.parseInline(tokens);},
 image({text}){return escape(text);}
}});
const delimiters=/\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]*\x60|\\\$|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)([^$\n]+?[^\s$]|[^\s$])\$/g;
export function mathMarkup(text){
 if(!text.includes('$')&&!text.includes('\\[')&&!text.includes('\\('))return null;
 const parts=[];
 let prefix='RELAYMATH';
 while(text.includes(prefix))prefix+='X';
 const body=text.replace(delimiters,(raw,block,display,inline,short)=>{
  const formula=block??display??inline??short;
  if(!formula||formula.length>4096||parts.length>=150)return raw;
  try{
   const html=katex.renderToString(formula,{displayMode:!!(block||display),output:'html',throwOnError:true,trust:false,strict:'ignore',maxExpand:500,maxSize:40});
   parts.push(html);
   return prefix+parts.length+'END';
  }catch{return raw;}
 });
 if(!parts.length)return null;
 try{return parser.parse(body).replace(new RegExp(prefix+'(\\d+)END','g'),(_,n)=>parts[n-1]);}
 catch{return null;}
}
