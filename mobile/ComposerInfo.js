import React,{useEffect,useRef,useState} from 'react';
import {Animated,Easing,StyleSheet,View,ScrollView,Modal,Pressable,useWindowDimensions} from 'react-native';
import Svg,{Circle} from 'react-native-svg';
import Folder from 'lucide-react-native/icons/folder-open';
import Gauge from 'lucide-react-native/icons/gauge';
import Database from 'lucide-react-native/icons/database';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import Check from 'lucide-react-native/icons/check';
import Cpu from 'lucide-react-native/icons/cpu';
import Zap from 'lucide-react-native/icons/zap';
import X from 'lucide-react-native/icons/x';
import {Enter,Fold,Glass,Label,Mark,PulseDot,Tap,fill,row,useTheme} from './ui';

const PROVIDER_NAMES = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  mistral: 'Mistral',
  xai: 'xAI',
  local: 'Ollama',
};

function Ring({left,size=18}){
 const t=useTheme();
 const known=Number.isFinite(left);
 const color=!known?t.muted:left<10?t.danger:left<25?'#eda740':t.success;
 return <Svg width={size} height={size} viewBox="0 0 24 24">
   <Circle cx={12} cy={12} r={9} strokeWidth={4} stroke={t.line} fill="none"/>
   {known&&<Circle cx={12} cy={12} r={9} strokeWidth={4} stroke={color} fill="none" strokeDasharray={[56.55,56.55]} strokeDashoffset={56.55*(1-left/100)} transform="rotate(-90 12 12)"/>}
 </Svg>;
}

export function LimitPopover({ open, onClose, relay, onAll }) {
  const t = useTheme();
  const { chat } = relay;
  const [visible, setVisible] = useState(open);
  const anim = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    if (open) {
      setVisible(true);
      if (!t.motion) {
        anim.setValue(1);
        return;
      }
      const run = Animated.timing(anim, {
        toValue: 1,
        duration: 280,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: true,
      });
      run.start();
      return () => run.stop();
    } else if (visible) {
      if (!t.motion) {
        anim.setValue(0);
        setVisible(false);
        return;
      }
      const run = Animated.timing(anim, {
        toValue: 0,
        duration: 220,
        easing: Easing.bezier(0.65, 0, 0.35, 1),
        useNativeDriver: true,
      });
      run.start(({ finished }) => {
        if (finished) setVisible(false);
      });
      return () => run.stop();
    }
  }, [open, t.motion]);

  if (!visible) return null;

  const limitTone = (left) => (!Number.isFinite(left) ? t.muted : left >= 50 ? '#4ade80' : left > 15 ? '#f5c542' : t.danger);
  const providerName = PROVIDER_NAMES[chat.provider] || chat.provider || 'Usage';
  const card =
    (chat.providerLimits?.windows?.length ? chat.providerLimits : null) ||
    relay.limits?.find((c) => c.provider === chat.provider) ||
    chat.providerLimits ||
    (chat.quota
      ? {
          provider: chat.provider || 'active',
          name: providerName,
          logo: chat.logo,
          mono: chat.mono,
          windows: Number.isFinite(chat.quota.left)
            ? [{ label: chat.quota.label || 'Usage limit', left: Math.round(chat.quota.left), reset: '' }]
            : [],
          note: !Number.isFinite(chat.quota.left) ? chat.quota.label : '',
        }
      : null);

  return (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#00000075', opacity: anim }]}
        />
        <Pressable style={fill} onPress={onClose} />
        <Animated.View
          style={{
            width: '100%',
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            backgroundColor: t.card,
            borderTopWidth: 1,
            borderColor: t.line,
            paddingTop: 10,
            paddingHorizontal: 18,
            paddingBottom: 28,
            gap: 14,
            transform: [
              {
                translateY: anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [360, 0],
                }),
              },
            ],
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 38,
              height: 4,
              borderRadius: 2,
              backgroundColor: t.line,
              marginBottom: 2,
            }}
          />
          <View style={[row, { gap: 10 }]}>
            <Mark item={card || chat} size={22} />
            <Label strong size={17} style={fill} numberOfLines={1}>
              {card?.name || providerName}
            </Label>
            <Tap label="Close limits" hitSlop={8} onPress={onClose} style={{ padding: 4 }}>
              <X size={18} color={t.muted} />
            </Tap>
          </View>

          {card?.windows?.length ? (
            <View style={{ gap: 13 }}>
              {card.windows.map((w, idx) => {
                const pct = Number.isFinite(w.left) ? Math.max(0, Math.min(100, w.left)) : 0;
                const col = limitTone(w.left);
                return (
                  <View key={idx} style={{ gap: 6 }}>
                    <View style={row}>
                      <Label size={14} style={fill} numberOfLines={1}>
                        {w.label}
                      </Label>
                      <Label strong size={14} style={{ fontVariant: ['tabular-nums'] }}>
                        {w.valueText || (Number.isFinite(w.left) ? w.left + '% left' : '—')}
                      </Label>
                    </View>
                    <View style={{ height: 7, borderRadius: 4, backgroundColor: t.line, overflow: 'hidden' }}>
                      <View style={{ height: 7, borderRadius: 4, backgroundColor: col, width: pct + '%' }} />
                    </View>
                    {!!w.reset && (
                      <Label muted size={12.5}>
                        {w.reset}
                      </Label>
                    )}
                  </View>
                );
              })}
            </View>
          ) : (
            <Label muted size={13.5}>
              {card?.note || 'Checking limits…'}
            </Label>
          )}

          {!!card?.note && !!card?.windows?.length && (
            <Label muted size={12.5}>
              {card.note}
            </Label>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

function StatsSheet({ open, onClose, stats }) {
  const t = useTheme();
  const [visible, setVisible] = useState(open);
  const anim = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    if (open) {
      setVisible(true);
      if (!t.motion) {
        anim.setValue(1);
        return;
      }
      const run = Animated.timing(anim, {
        toValue: 1,
        duration: 280,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: true,
      });
      run.start();
      return () => run.stop();
    } else if (visible) {
      if (!t.motion) {
        anim.setValue(0);
        setVisible(false);
        return;
      }
      const run = Animated.timing(anim, {
        toValue: 0,
        duration: 220,
        easing: Easing.bezier(0.65, 0, 0.35, 1),
        useNativeDriver: true,
      });
      run.start(({ finished }) => {
        if (finished) setVisible(false);
      });
      return () => run.stop();
    }
  }, [open, t.motion]);

  if (!visible) return null;

  const leftEntry = stats.find((s) => /%\s*left/i.test(s));
  const leftPct = leftEntry ? Math.max(0, Math.min(100, parseFloat(leftEntry))) : null;
  const leftTone = leftPct == null ? t.muted : leftPct >= 50 ? '#4ade80' : leftPct > 15 ? '#f5c542' : t.danger;
  const cards = stats
    .filter((s) => s !== leftEntry)
    .map((s) => {
      if (/turn/i.test(s)) return { label: 'Turns', value: s.replace(/\s*turns?/i, ''), Icon: Gauge };
      if (/tok\/s/i.test(s)) return { label: 'Speed', value: s, Icon: Zap };
      if (/tok/i.test(s)) return { label: 'Tokens', value: s.replace(/\s*tok$/i, ''), Icon: Database };
      if (/cache/i.test(s)) return { label: 'Cache', value: s.replace(/^cache\s*/i, ''), Icon: Cpu };
      return { label: 'Metric', value: s, Icon: Gauge };
    });

  return (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#00000075', opacity: anim }]}
        />
        <Pressable style={fill} onPress={onClose} />
        <Animated.View
          style={{
            width: '100%',
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            backgroundColor: t.card,
            borderTopWidth: 1,
            borderColor: t.line,
            paddingTop: 10,
            paddingHorizontal: 18,
            paddingBottom: 30,
            gap: 14,
            transform: [
              {
                translateY: anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [340, 0],
                }),
              },
            ],
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 38,
              height: 4,
              borderRadius: 2,
              backgroundColor: t.line,
              marginBottom: 2,
            }}
          />
          <View style={[row, { gap: 10 }]}>
            <Gauge size={19} color={t.accent} />
            <Label strong size={17} style={fill}>
              Conversation statistics
            </Label>
            <Tap label="Close statistics" hitSlop={8} onPress={onClose} style={{ padding: 4 }}>
              <X size={18} color={t.muted} />
            </Tap>
          </View>

          {!stats.length ? (
            <Label muted size={13.5}>
              No usage reported yet for this conversation.
            </Label>
          ) : (
            <>
              {leftPct !== null && (
                <Glass radius={15} style={{ padding: 14, gap: 8 }}>
                  <View style={row}>
                    <Label muted size={13} style={fill}>
                      Context window
                    </Label>
                    <Label strong size={14} color={leftTone} style={{ fontVariant: ['tabular-nums'] }}>
                      {Math.round(leftPct)}% left
                    </Label>
                  </View>
                  <View style={{ height: 7, borderRadius: 4, backgroundColor: t.line, overflow: 'hidden' }}>
                    <View style={{ height: 7, borderRadius: 4, backgroundColor: leftTone, width: leftPct + '%' }} />
                  </View>
                </Glass>
              )}

              {cards.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {cards.map((c, idx) => {
                    const Icon = c.Icon;
                    return (
                      <Glass
                        key={idx}
                        radius={15}
                        style={{
                          flexGrow: 1,
                          minWidth: '45%',
                          padding: 13,
                          gap: 6,
                        }}
                      >
                        <View style={[row, { gap: 6 }]}>
                          <Icon size={14} color={t.muted} />
                          <Label muted size={12}>
                            {c.label}
                          </Label>
                        </View>
                        <Label strong size={20} style={{ fontVariant: ['tabular-nums'] }}>
                          {c.value}
                        </Label>
                      </Glass>
                    );
                  })}
                </View>
              )}
            </>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

export function ComposerInfo({relay,multi,usage,models,onToggleLimits}){
 const t=useTheme();
 const {chat,folders}=relay;
 // The computer this phone is linked to, with a dot for the state of the link: green connected, orange (re)connecting, red disconnected.
 const device=multi?.computers?.find(c=>c.id===multi.activeId);
 const link=device?multi.relays?.[device.id]:relay;
 const dot=!link?.status?t.success:link.status.startsWith('Disconnected')?t.danger:'#e7a54a';
 const deviceName=device?.name||'Computer';
 const [open,set]=useState(false);
 const [statsOpen,setStatsOpen]=useState(false);
 const {width,fontScale}=useWindowDimensions();
 const compact=width/fontScale<392;
 const stats=chat.stats||[], turns=stats.find(s=>s.includes('turn')), tokens=stats.find(s=>s.endsWith(' tok')),left=stats.find(s=>s.endsWith('% left'));
 const small=[row,{gap:3}];
 const size=compact?10.5:11.5;
 return <View style={[row,{height:32,paddingHorizontal:5,gap:compact?4:8}]}>
  <View style={[row,{flex:1,minWidth:0,justifyContent:'flex-start'}]}>
   <View accessible accessibilityLabel={'Connected device · '+deviceName+' · '+(link?.status||'connected')} style={[...small,{maxWidth:'100%',gap:5}]}>
    <PulseDot color={dot} active={Boolean(link?.status&&!link.status.startsWith('Disconnected'))} size={7}/>
    <Label size={size} muted numberOfLines={1} style={{flexShrink:1}}>{deviceName}</Label>
   </View>
  </View>
  <Tap label="Conversation statistics" onPress={()=>setStatsOpen(true)} style={[row,{gap:compact?5:9,justifyContent:'center',flexShrink:1}]}>
   {!!turns&&<View style={small}><Gauge size={13} color={t.muted}/><Label numberOfLines={1} muted size={size}>{turns.split(' ').slice(0,compact?1:2).join(' ')}</Label></View>}
   {!!tokens&&<View style={small}><Database size={12} color={t.muted}/><Label numberOfLines={1} muted size={size}>{compact?tokens.split(' ')[0]:tokens}</Label></View>}
   {!!left&&<View style={small}><Ring left={parseFloat(left)} size={13}/><Label numberOfLines={1} muted size={size}>{compact?left.split(' ')[0]:left}</Label></View>}
  </Tap>
  <StatsSheet open={statsOpen} onClose={()=>setStatsOpen(false)} stats={stats}/>
  <View style={[row,{flex:1,minWidth:0,justifyContent:'flex-end',gap:compact?5:8}]}>
   <Tap style={[...small,{justifyContent:'flex-end',flexShrink:1}]} disabled={relay.pending} onPress={models}><Label muted size={size} numberOfLines={1} style={{textTransform:'capitalize'}}>{chat.mode}</Label><ChevronDown size={11} color={t.muted}/></Tap>
   <Tap label={chat.quota?.label||'Usage'} hitSlop={6} onPress={()=>{relay.act({type:'usage'});onToggleLimits?.();}}><Ring left={chat.quota?.left} size={19}/></Tap>
  </View>
  <Modal visible={open} transparent animationType={t.motion?'fade':'none'} onRequestClose={()=>set(false)}>
   <Pressable onPress={()=>set(false)} style={{flex:1,justifyContent:'flex-end',backgroundColor:'#0007'}}>
    <Enter axis="y" distance={44} duration={260} style={{maxHeight:'65%',padding:20,paddingBottom:40,borderTopLeftRadius:24,borderTopRightRadius:24,backgroundColor:t.card}}>
     <Label strong size={19}>Workspace</Label>
     <ScrollView>{folders?.map(f=><Tap style={[row,{paddingVertical:16}]} key={f.key} onPress={()=>{set(false);if(!f.selected)relay.act({type:'folder',key:f.key});}}>
       <Folder size={17} color={t.accent}/><Label style={fill}>{f.name}</Label>{f.selected&&<Check size={18} color={t.accent}/>}
     </Tap>)}
     {!folders?.length&&<Label muted>{folders?'Add a folder on your computer.':'Loading…'}</Label>}</ScrollView>
    </Enter>
   </Pressable>
  </Modal>
 </View>;
}
