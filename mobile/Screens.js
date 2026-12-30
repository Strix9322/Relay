import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, FlatList, LayoutAnimation, Modal, ScrollView, SectionList, Switch, TextInput, View } from 'react-native';
import {RouterFilters,defaultFilters,byRouter} from './RouterFilters';
import Star from 'lucide-react-native/icons/star';
import { Options, OptionDetail, DesktopSettings, SectionDetail } from './Controls';
import Check from 'lucide-react-native/icons/check';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import CirclePlus from 'lucide-react-native/icons/circle-plus';
import Download from 'lucide-react-native/icons/download';
import EyeOff from 'lucide-react-native/icons/eye-off';
import Laptop from 'lucide-react-native/icons/laptop';
import Pencil from 'lucide-react-native/icons/pencil';
import Plus from 'lucide-react-native/icons/plus';
import Search from 'lucide-react-native/icons/search';
import Trash2 from 'lucide-react-native/icons/trash-2';
import Unplug from 'lucide-react-native/icons/unplug';
import X from 'lucide-react-native/icons/x';
import { AnimatedChevron, Dots, Enter, Glass, Label, Mark, PopScale, PulseDot, Tap, fill, haptic, row, shortModelName, useTheme } from './ui';
import themes from './themes.json';
import { Group, SettingRow } from './SettingsUI';
import { device } from './useRelay';

const pad = { paddingHorizontal: 18 };
const content = { paddingHorizontal: 16, paddingBottom: 110 };
const unit = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
function SearchBar({ query, set, placeholder }) {
  const t = useTheme();
  return (
    <Glass radius={14} style={[row, { paddingHorizontal: 12, marginHorizontal: 16, marginBottom: 12 }]}>
      <Search color={t.muted} size={18} />
      <TextInput
        value={query}
        onChangeText={set}
        placeholder={placeholder}
        placeholderTextColor={t.muted}
        autoCorrect={false}
        autoCapitalize="none"
        style={{ flex: 1, color: t.text, fontSize: 15, height: 45, fontFamily: t.fonts ? 'Inter' : undefined }}
      />
      {!!query && (
        <Tap label="Clear search" hitSlop={9} onPress={() => set('')}>
          <X color={t.muted} size={18} />
        </Tap>
      )}
    </Glass>
  );
}
export function Heading({ title, children }) {
  return (
    <View style={[row, pad, { paddingVertical: 16 }]}>
      <Label strong size={29} style={fill}>
        {title}
      </Label>
      {children}
    </View>
  );
}
function Empty({ ready, message }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingTop: 42 }}>
      {ready ? <Label muted>{message}</Label> : <ActivityIndicator color={t.accent} />}
    </View>
  );
}
function Favorite({active,press}){
  const t=useTheme();
  return <Tap hitSlop={6} label={active?'Remove favorite':'Add favorite'} onPress={e=>{e.stopPropagation();press();}} style={{padding:5}}>
    <PopScale trigger={active}><Star size={18} color={active?t.accent:t.muted} fill={active?t.accent:'transparent'}/></PopScale>
  </Tap>;
}

export function Models({ relay, back, notify }) {
  const t = useTheme();
  const [query, set] = useState('');
  const [filters,update]=useState(defaultFilters);
  const [optionKind, setOptionKind] = useState('');
  const sections=React.useMemo(()=>{
  const groups = new Map();
  const starred=[];
  for (const item of relay.models || []) {
    if (
      ![item.provider, item.providerName, item.model, item.label]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      continue;
    if(item.favorite)starred.push(item);
    if (!groups.has(item.provider))
      groups.set(item.provider, { key: item.provider, title: item.providerName || item.provider, data: [] });
    if(item.provider==='openrouter'&&((item.kind||'text')!==filters.kind||filters.price!=='all'&&item.bucket!==filters.price))continue;
    groups.get(item.provider).data.push(item);
  }
  groups.get('openrouter')?.data.sort(byRouter(filters.sort));
  return [...(starred.length?[{key:'favorites',title:'Favorites',data:starred}]:[]),...groups.values()];
  },[relay.models,query,filters]);
  if (optionKind) {
    return <OptionDetail kind={optionKind} relay={relay} back={() => setOptionKind('')} />;
  }
  return (
    <>
      <View style={[row, pad, { height: 64 }]}>
        <Tap hitSlop={10} label="Back" onPress={back}>
          <ChevronLeft color={t.text} />
        </Tap>
        <Label size={22} strong style={fill}>Models</Label><Tap onPress={back}><Label color={t.accent} strong>Done</Label></Tap>
      </View>
      <SearchBar query={query} set={set} placeholder="Search models or providers" />
      <SectionList
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        sections={sections} ListHeaderComponent={!query?<Options relay={relay} onOpen={setOptionKind}/>:null}
        keyExtractor={(item) => item.provider + ':' + item.model}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 30 }}
        ListEmptyComponent={<Empty ready={relay.models} message="No available models" />}
        renderSectionHeader={({ section }) => (
          <View><View style={[row, { backgroundColor: t.bg, padding: 10 }]}>
            <Label size={13} muted strong>
              {section.title}
            </Label>
            <Label muted size={12}>
              {section.data.length}
            </Label>
          </View>
          {section.key==='openrouter'&&<RouterFilters filters={filters} update={update} models={relay.models}/>}</View>
        )}
        renderItem={({ item, section }) => {
          const isFavSection = section.key === 'favorites';
          const current = relay.chat.imageModel?item.provider==='openrouter'&&relay.chat.imageModel==='openrouter:'+item.model:relay.chat?.provider === item.provider && item.model === relay.chat?.model;
          return (
            <Tap
              onPress={() => {
                if (!current) {
                  relay.act({ type: 'model', model: item.model, provider: item.provider });
                  notify?.(
                    relay.chat?.busy
                      ? shortModelName(item.label) + ' — will be used for the next reply'
                      : 'Switched to ' + shortModelName(item.label),
                    { model: item },
                  );
                }
              }}
              style={[
                row,
                {
                  borderRadius: 14,
                  backgroundColor: current ? t.bubble : 'transparent',
                  padding: 13,
                  gap: 14,
                },
              ]}
            >
              <Mark item={item} />
              <View style={fill}>
                <View style={[row, { gap: 7 }]}>
                  <Label numberOfLines={1} style={{ flexShrink: 1 }}>
                    {shortModelName(item.label)}
                  </Label>
                  {isFavSection && !!(item.providerName || item.provider) && (
                    <Label muted size={12.5} numberOfLines={1}>
                      {item.providerName || item.provider}
                    </Label>
                  )}
                </View>
                {!!item.price && <Label muted size={12}>{item.price}</Label>}
              </View>
              <Favorite active={item.favorite} press={()=>relay.act({type:'favorite',provider:item.provider,model:item.model})}/>
              {current && <Check size={18} color={t.accent} />}
            </Tap>
          );
        }}
      />
    </>
  );
}

function UsageBar({ ratio, color }) {
  const t = useTheme();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const anim = useRef(new Animated.Value(t.motion ? 0 : clamped)).current;
  useEffect(() => {
    const run = Animated.timing(anim, {
      toValue: clamped,
      duration: t.motion ? 360 : 0,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: false,
    });
    run.start();
    return () => run.stop();
  }, [clamped, t.motion]);
  return (
    <View style={{ backgroundColor: t.line, borderRadius: 4, height: 5, overflow: 'hidden' }}>
      <Animated.View
        style={{
          backgroundColor: color || t.accent,
          borderRadius: 4,
          height: 5,
          width: anim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
        }}
      />
    </View>
  );
}

function Segmented({ options, index, onChange }) {
  const t = useTheme();
  const [segW, setSegW] = useState(0);
  const slide = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    const run = Animated.timing(slide, {
      toValue: index,
      duration: t.motion ? 280 : 0,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [index, t.motion]);
  return (
    <View onLayout={(e) => setSegW((e.nativeEvent.layout.width - 10) / options.length)}>
      <Glass radius={15} style={[row, { padding: 4, gap: 0 }]}>
        {segW > 0 && (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 4,
              top: 4,
              bottom: 4,
              width: segW,
              borderRadius: 11,
              backgroundColor: t.bubble,
              transform: [{ translateX: Animated.multiply(slide, segW) }],
            }}
          />
        )}
        {options.map((name, i) => (
          <Tap
            key={name}
            haptic="selection"
            onPress={() => onChange(i)}
            style={{
              flex: 1,
              borderRadius: 11,
              paddingVertical: 9,
              alignItems: 'center',
            }}
          >
            <Label strong size={14} muted={index !== i}>
              {name}
            </Label>
          </Tap>
        ))}
      </Glass>
    </View>
  );
}

const USAGE_TABS = [
  ['limits', 'Limits'],
  ['tokens', 'Tokens'],
  ['cost', 'Cost'],
];

export const Usage = React.memo(function Usage({ relay, initialTab = 'limits', setTabExternal }) {
  const t = useTheme();
  const [period, setPeriod] = useState(1);
  const [localTab, setLocalTab] = useState(initialTab);
  const rawTab = setTabExternal ? initialTab : localTab;
  const tab = USAGE_TABS.some(([k]) => k === rawTab) ? rawTab : 'limits';
  const setTab = setTabExternal || setLocalTab;
  const tabIndex = USAGE_TABS.findIndex(([k]) => k === tab);
  const data = relay.usage?.[period];
  const limitTone = (left) => (!Number.isFinite(left) ? t.muted : left >= 50 ? t.success : left > 15 ? '#e0a84b' : t.danger);
  const limitCards = relay.limits;

  const costProviders = data
    ? [...data.providers].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens)
    : [];

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 110 }}>
      <Heading title="Usage" />
      <View style={[pad, { gap: 14 }]}>
        <Segmented
          options={USAGE_TABS.map(([, label]) => label)}
          index={tabIndex}
          onChange={(i) => setTab(USAGE_TABS[i][0])}
        />
        {tab === 'limits' ? (
          limitCards === null ? (
            <Empty />
          ) : !limitCards.length ? (
            <Glass style={{ padding: 18, gap: 6 }}>
              <Label strong>No limit data yet</Label>
              <Label muted size={13}>
                Connect a subscription agent or API provider on Relay Desktop to view limits.
              </Label>
            </Glass>
          ) : (
            limitCards.map((card) => (
              <Glass key={card.provider + card.name} style={{ padding: 16, gap: 12 }}>
                <View style={[row, { gap: 10 }]}>
                  <Mark item={card} size={22} />
                  <View style={fill}>
                    <Label strong size={16}>
                      {card.name}
                    </Label>
                    {!!card.subtitle && (
                      <Label muted size={12}>
                        {card.subtitle}
                      </Label>
                    )}
                  </View>
                </View>
                {card.windows?.map((w, idx) => (
                  <View key={idx} style={{ gap: 6 }}>
                    <View style={row}>
                      <Label size={13} style={fill} numberOfLines={1}>
                        {w.label}
                      </Label>
                      <Label strong size={13} color={limitTone(w.left)}>
                        {w.valueText || (Number.isFinite(w.left) ? w.left + '% left' : '—')}
                      </Label>
                    </View>
                    <UsageBar ratio={Number.isFinite(w.left) ? w.left / 100 : 0} color={limitTone(w.left)} />
                    {!!w.reset && (
                      <Label muted size={11.5}>
                        {w.reset}
                      </Label>
                    )}
                  </View>
                ))}
                {!!card.note && (
                  <Label muted size={12.5} style={{ lineHeight: 18 }}>
                    {card.note}
                  </Label>
                )}
              </Glass>
            ))
          )
        ) : (
          <>
            <Segmented options={['24 hours', '7 days', '30 days']} index={period} onChange={setPeriod} />
            {!data ? (
              <Empty />
            ) : tab === 'cost' ? (
              <>
                <Glass style={{ padding: 18, gap: 6 }}>
                  <Label muted>Estimated cost</Label>
                  <Label size={36} strong>
                    ${data.cost.toFixed(2)}
                  </Label>
                  <Label muted size={14}>
                    {data.count} requests · {unit(data.tokens)} tokens
                  </Label>
                  {!!data.unpriced && (
                    <Label muted size={12}>
                      {data.unpriced} requests without pricing
                    </Label>
                  )}
                </Glass>
                <Label strong size={18}>
                  Providers
                </Label>
                {costProviders.map((item) => (
                  <View key={item.provider} style={{ gap: 8 }}>
                    <View style={row}>
                      <Label style={fill}>{item.name}</Label>
                      <Label muted size={13}>
                        ${item.cost.toFixed(2)} · {unit(item.tokens)}
                      </Label>
                    </View>
                    <UsageBar ratio={data.cost > 0 ? item.cost / data.cost : 0} />
                  </View>
                ))}
                {!costProviders.length && <Label muted>No cost recorded for this period.</Label>}
              </>
            ) : (
              <>
                <Glass style={{ padding: 18, gap: 6 }}>
                  <Label muted>Total tokens</Label>
                  <Label size={36} strong>
                    {unit(data.tokens)}
                  </Label>
                  <Label muted size={14}>
                    {data.count} requests · ${data.cost.toFixed(2)} estimated
                  </Label>
                  {!!data.unpriced && (
                    <Label muted size={12}>
                      {data.unpriced} requests without pricing
                    </Label>
                  )}
                </Glass>
                <Label strong size={18}>
                  Providers
                </Label>
                {data.providers.map((item) => (
                  <View key={item.provider} style={{ gap: 8 }}>
                    <View style={row}>
                      <Label style={fill}>{item.name}</Label>
                      <Label muted size={13}>
                        {unit(item.tokens)} · ${item.cost.toFixed(2)}
                      </Label>
                    </View>
                    <UsageBar ratio={item.tokens / Math.max(1, data.tokens)} />
                  </View>
                ))}
                {!data.providers.length && <Label muted>No usage recorded for this period.</Label>}
              </>
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
});

export const Settings = React.memo(function Settings({ relay, multi, updater, prefs, change, leave }) {
  const t = useTheme();
  const [query, set] = useState('');
  const [activeKey, setActiveKey] = useState('');
  const [editingId, setEditingId] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const activeSection = activeKey ? relay.settings?.find((s) => s.key === activeKey) : null;
  if (activeSection) {
    return <SectionDetail section={activeSection} relay={relay} back={() => setActiveKey('')} />;
  }
  const computers = multi?.computers || [];
  const startRename = (c) => {
    if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setEditingId(c.id);
    setNameDraft(c.name || '');
  };
  const saveRename = (id) => {
    if (nameDraft.trim()) multi?.rename?.(id, nameDraft);
    if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setEditingId('');
    setNameDraft('');
  };
  return (
    <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingBottom: 118 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12 }}>
        <Label strong size={24}>Settings</Label>
      </View>
      <SearchBar query={query} set={set} placeholder="Search settings" />
      <View style={{ paddingHorizontal: 16, gap: 20 }}>
        {!query && (
          <>
            <Group
              title={computers.length > 1 ? `Computers · ${computers.length}` : 'Computer'}
              action={
                <Tap onPress={multi?.add} hitSlop={10} style={[row, { gap: 4 }]}>
                  <Plus size={14} color={t.accent} />
                  <Label strong size={13} color={t.accent}>Add</Label>
                </Tap>
              }
            >
                {computers.map((c, idx) => {
                  const active = c.id === multi.activeId;
                  const r = multi.relays[c.id];
                  const statusText = r?.status || (r?.transport ? 'Connected · ' + r.transport : 'Connecting…');
                  const dotColor = !r?.status ? t.success : r.status.startsWith('Disconnected') ? t.danger : '#e7a54a';
                  const isEditing = editingId === c.id;
                  return (
                    <View
                      key={c.id}
                      style={{
                        
                      }}
                    >
                      <Tap
                        onPress={() => multi.select(c.id)}
                        style={[
                          row,
                          {
                            gap: 11,
                            paddingVertical: 12,
                            paddingHorizontal: 14,
                          },
                        ]}
                      >
                        <Laptop size={20} color={active ? t.accent : t.muted} strokeWidth={1.8} />
                        <View style={[fill, { gap: 2 }]}>
                          <View style={[row, { gap: 6 }]}>
                            <Label strong size={14.5} numberOfLines={1} style={{ flexShrink: 1 }}>
                              {c.name}
                            </Label>
                            {c.hideDeviceName && <EyeOff size={13} color={t.muted} />}
                          </View>
                          <View style={[row, { gap: 6 }]}>
                            <PulseDot color={dotColor} active={Boolean(r?.status && !r.status.startsWith('Disconnected'))} size={6} />
                            <Label size={12} muted numberOfLines={1} style={fill}>
                              {statusText}
                            </Label>
                          </View>
                        </View>
                        {active && <Check size={16} color={t.accent} />}
                        <Tap
                          label={'Rename ' + c.name}
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation();
                            if (isEditing) setEditingId('');
                            else startRename(c);
                          }}
                          style={{ padding: 6 }}
                        >
                          <Pencil size={15} color={isEditing ? t.accent : t.muted} />
                        </Tap>
                        <Tap
                          label={'Disconnect ' + c.name}
                          haptic="warning"
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation();
                            multi.remove(c.id);
                          }}
                          style={{ padding: 6 }}
                        >
                          <Trash2 size={15} color={t.muted} />
                        </Tap>
                      </Tap>
                      {isEditing && (
                        <Enter axis="y" distance={-4} duration={180} style={[row, { gap: 8, paddingHorizontal: 14, paddingBottom: 10, paddingTop: 4 }]}>
                          <TextInput
                            autoFocus
                            value={nameDraft}
                            onChangeText={setNameDraft}
                            onSubmitEditing={() => saveRename(c.id)}
                            maxLength={40}
                            placeholder="Device name"
                            placeholderTextColor={t.muted}
                            returnKeyType="done"
                            style={{
                              flex: 1,
                              height: 38,
                              paddingHorizontal: 11,
                              borderRadius: 10,
                              backgroundColor: t.bg,
                              borderWidth: 1,
                              borderColor: t.accent + '66',
                              color: t.text,
                              fontSize: 14,
                              fontFamily: t.fonts ? 'Inter' : undefined,
                            }}
                          />
                          <Tap
                            onPress={() => saveRename(c.id)}
                            style={{
                              height: 38,
                              paddingHorizontal: 13,
                              borderRadius: 10,
                              backgroundColor: t.accent,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Label strong size={13} color={t.ink}>
                              Save
                            </Label>
                          </Tap>
                          <Tap
                            label="Cancel rename"
                            onPress={() => setEditingId('')}
                            style={{
                              width: 34,
                              height: 38,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <X size={16} color={t.muted} />
                          </Tap>
                        </Enter>
                      )}
                    </View>
                  );
                })}
            </Group>

            <Group title="This phone">
              <SettingRow key="name" icon={EyeOff} title="Hide device name" note={`Pair as "Phone" instead of ${device}`}>
                <Switch
                  trackColor={{ true: t.accent, false: t.line }}
                  value={Boolean(prefs.hideDeviceName)}
                  onValueChange={(v) => change('hideDeviceName', v)}
                />
              </SettingRow>
              {!!updater && (
                <SettingRow
                  key="update"
                  icon={Download}
                  title={updater.available ? `Update available · ${updater.tag}` : `Relay Mobile v${updater.currentVersion}`}
                  note={updater.error || (updater.checking ? 'Checking GitHub releases…' : updater.available ? 'New release ready from Strix9322/Relay' : updater.latestVersion ? 'Up to date' : 'Checks GitHub releases')}
                >
                  <Tap
                    haptic={updater.available ? 'success' : 'light'}
                    disabled={updater.checking}
                    onPress={updater.available ? updater.install : () => updater.check(true)}
                    style={{ paddingVertical: 7, paddingHorizontal: 13, borderRadius: 10, backgroundColor: updater.available ? t.accent : t.bubble }}
                  >
                    <Label strong size={12.5} color={updater.available ? t.ink : t.text}>{updater.available ? 'Install' : updater.checking ? '…' : 'Check'}</Label>
                  </Tap>
                </SettingRow>
              )}
            </Group>
          </>
        )}

        {/* The computer's own settings and the way out exist only with a computer. */}
        {computers.length > 0 && <DesktopSettings relay={relay} query={query} onOpen={setActiveKey} />}

        {computers.length > 0 && (
          <Group>
            <SettingRow icon={Unplug} tint={t.danger} title="Disconnect this computer" onPress={leave} />
          </Group>
        )}
      </View>
    </ScrollView>
  );
});
