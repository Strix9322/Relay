import React,{useEffect,useRef,useState} from 'react';
import {Animated,Easing,StyleSheet,View,ScrollView,Modal,Pressable} from 'react-native';
import Folder from 'lucide-react-native/icons/folder-open';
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

          {!!card?.note && !!card?.windows?.length && !card.windows.some((w) => /credit/i.test(w.label || '')) && (
            <Label muted size={12.5}>
              {card.note}
            </Label>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

// The folder the chat works in, picked from the + menu.
export function WorkspaceSheet({open,onClose,relay}){
 const t=useTheme();
 const {folders}=relay;
 return <Modal visible={open} transparent animationType={t.motion?'fade':'none'} onRequestClose={onClose}>
   <Pressable onPress={onClose} style={{flex:1,justifyContent:'flex-end',backgroundColor:'#0007'}}>
    <Enter axis="y" distance={44} duration={260} style={{maxHeight:'65%',padding:20,paddingBottom:40,borderTopLeftRadius:24,borderTopRightRadius:24,backgroundColor:t.card}}>
     <Label strong size={19}>Workspace</Label>
     <ScrollView>{folders?.map(f=><Tap style={[row,{paddingVertical:16}]} key={f.key} onPress={()=>{onClose();if(!f.selected)relay.act({type:'folder',key:f.key});}}>
       <Folder size={17} color={t.accent}/><Label style={fill}>{f.name}</Label>{f.selected&&<Check size={18} color={t.accent}/>}
     </Tap>)}
     {!folders?.length&&<Label muted>{folders?'Add a folder on your computer.':'Loading…'}</Label>}</ScrollView>
    </Enter>
   </Pressable>
  </Modal>;
}
