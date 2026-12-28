import React,{useState} from 'react';
import {ScrollView,TextInput,View} from 'react-native';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import {Label,Tap,fill,row,useTheme} from './ui';

const working=agent=>agent.status==='queued'||agent.status==='running';

// The subagents of the chat, above the message box: folded to one line, opened to their tasks, reports and a way to
// stop one or give it the next task.
export function Agents({agents,act}){
 const t=useTheme();
 const [open,setOpen]=useState(false);
 const [chosen,choose]=useState(null);
 const [text,setText]=useState('');
 if(!agents?.length)return null;
 const busy=agents.filter(working).length;
 const color=agent=>working(agent)?t.accent:agent.status==='completed'?'#22a06b':'#e5484d';
 function send(agent){
   if(!text.trim())return;
   if(act({type:'agentMessage',key:agent.id,text:text.trim()}))setText('');
 }
 const Chevron=open?ChevronDown:ChevronUp;
 return (
   <View style={{marginBottom:6,borderRadius:16,borderWidth:1,borderColor:t.line,backgroundColor:t.card,overflow:'hidden'}}>
     <Tap label="Subagents" onPress={()=>setOpen(!open)} style={[row,{paddingHorizontal:14,paddingVertical:10,gap:8}]}>
       <Label size={13} strong style={fill}>{agents.length+(agents.length===1?' subagent':' subagents')+(busy?' \u00b7 '+busy+' working':'')}</Label>
       <Chevron size={16} color={t.muted} />
     </Tap>
     {open?(
       <ScrollView style={{maxHeight:280}} keyboardShouldPersistTaps="handled">
         {agents.map(agent=>(
           <View key={agent.id} style={{borderTopWidth:1,borderTopColor:t.line}}>
             <Tap onPress={()=>{choose(chosen===agent.id?null:agent.id);setText('');}} style={[row,{paddingHorizontal:14,paddingVertical:9,gap:10}]}>
               <View style={{width:8,height:8,borderRadius:4,backgroundColor:color(agent)}} />
               <View style={fill}>
                 <Label size={13} numberOfLines={1}>{agent.title}</Label>
                 <Label size={11.5} muted numberOfLines={1}>{agent.activity||agent.status}</Label>
               </View>
               {working(agent)&&!agent.native?(
                 <Tap hitSlop={8} label={'Stop '+agent.title} onPress={()=>act({type:'agentStop',key:agent.id})}>
                   <Label size={12} color="#e5484d" strong>Stop</Label>
                 </Tap>
               ):null}
             </Tap>
             {chosen===agent.id?(
               <View style={{paddingHorizontal:14,paddingBottom:10,gap:8}}>
                 {agent.brief?<Label selectable size={12} muted>{agent.brief}</Label>:null}
                 {agent.report?<Label selectable size={13}>{agent.report}</Label>:null}
                 {!working(agent)&&!agent.native?(
                   <View style={[row,{gap:8}]}>
                     <TextInput value={text} onChangeText={setText} maxLength={4000} multiline placeholder="Message this subagent" placeholderTextColor={t.muted}
                       style={{flex:1,color:t.text,fontSize:13,borderWidth:1,borderColor:t.line,borderRadius:12,paddingHorizontal:10,paddingVertical:6,maxHeight:90}} />
                     <Tap label="Send to subagent" onPress={()=>send(agent)}><Label size={13} strong color={t.accent}>Send</Label></Tap>
                   </View>
                 ):null}
               </View>
             ):null}
           </View>
         ))}
       </ScrollView>
     ):null}
   </View>
 );
}
