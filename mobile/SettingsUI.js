// The building blocks of the settings screens: a titled group on one flat card, and rows that all keep the same rhythm.
import React from 'react';
import { View } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { Label, Tap, fill, row, useTheme } from './ui';

export function Group({ title, action, children }) {
  const t = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: 7 }}>
      {(!!title || !!action) && (
        <View style={[row, { paddingHorizontal: 4, minHeight: 18 }]}>
          <Label muted strong size={13} style={fill}>{title}</Label>
          {action}
        </View>
      )}
      {items.length > 0 && (
        <View style={{ borderRadius: 16, backgroundColor: t.card, overflow: 'hidden' }}>
          {items.map((child, index) => (
            <View key={child.key ?? index}>
              {index > 0 && <View style={{ height: 0.7, marginLeft: 48, backgroundColor: t.line + '99' }} />}
              {child}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

// An icon, a title with an optional line under it, and whatever the row is for on the right.
export function SettingRow({ icon: Icon, tint, title, note, children, onPress, chevron, value }) {
  const t = useTheme();
  const body = (
    <>
      {!!Icon && <Icon size={20} color={tint || t.muted} strokeWidth={1.8} />}
      <View style={[fill, { gap: 2 }]}>
        <Label size={15.5} color={tint} numberOfLines={1}>{title}</Label>
        {!!note && <Label muted size={12.5}>{note}</Label>}
      </View>
      {value !== undefined && <Label muted size={13.5}>{value}</Label>}
      {children}
      {chevron && <ChevronRight size={17} color={t.muted} />}
    </>
  );
  const style = [row, { gap: 14, minHeight: 54, paddingVertical: 10, paddingHorizontal: 14 }];
  return onPress ? <Tap label={title} onPress={onPress} style={style}>{body}</Tap> : <View style={style}>{body}</View>;
}
