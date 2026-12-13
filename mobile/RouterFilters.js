import React, { useState } from 'react';
import { LayoutAnimation, View } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import { AnimatedChevron, Enter, Glass, Label, Tap, fill, row, useTheme } from './ui';

export const defaultFilters = { kind: 'text', price: 'all', sort: 'popular' };

export function byRouter(sort) {
  return (a, b) => {
    if (sort === 'name') return a.label.localeCompare(b.label);
    if (sort === 'cheap') return (a.cost ?? Infinity) - (b.cost ?? Infinity);
    if (sort === 'expensive') return (b.cost ?? -1) - (a.cost ?? -1);
    return (
      (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
      (b.created || 0) - (a.created || 0) ||
      a.model.localeCompare(b.model)
    );
  };
}

export function RouterFilters({ filters, update, models }) {
  const t = useTheme();
  const [open, setOpen] = useState('');

  const entries = React.useMemo(() => {
    const counts = {};
    for (const item of models || []) {
      if (item.provider === 'openrouter') {
        const k = item.kind || 'text';
        counts[k] = (counts[k] || 0) + 1;
      }
    }
    return {
      kind: ['text', 'image', 'video', 'audio']
        .filter((k) => counts[k])
        .map((k) => [k, k[0].toUpperCase() + k.slice(1), counts[k]]),
      price: [
        ['all', 'Any price'],
        ['free', 'Free'],
        ['low', 'Up to $1 / 1M'],
        ['mid', '$1–5 / 1M'],
        ['high', '$5–15 / 1M'],
        ['premium', 'Over $15 / 1M'],
      ],
      sort: [
        ['popular', 'Popular'],
        ['name', 'A–Z'],
        ['cheap', 'Cheapest'],
        ['expensive', 'Most expensive'],
      ],
    };
  }, [models]);

  function toggle(field) {
    if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen((prev) => (prev === field ? '' : field));
  }

  function pick(field, value) {
    if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    update({ ...filters, [field]: value });
    setOpen('');
  }

  const labelOf = (field) => {
    const hit = entries[field]?.find(([v]) => v === filters[field]);
    if (!hit) return '';
    return hit[2] != null ? `${hit[1]} (${hit[2]})` : hit[1];
  };

  const dirty =
    filters.kind !== defaultFilters.kind ||
    filters.price !== defaultFilters.price ||
    filters.sort !== defaultFilters.sort;

  const pills = [
    ['kind', labelOf('kind') || 'Type', filters.kind !== defaultFilters.kind],
    ['price', labelOf('price') || 'Price', filters.price !== defaultFilters.price],
    ['sort', labelOf('sort') || 'Sort', filters.sort !== defaultFilters.sort],
  ];

  return (
    <View style={{ gap: 8, paddingBottom: 10 }}>
      <View style={[row, { gap: 6 }]}>
        {pills.map(([field, text, active]) => {
          const isOpen = open === field;
          return (
            <Tap
              key={field}
              onPress={() => toggle(field)}
              accessibilityState={{ expanded: isOpen }}
              style={[
                row,
                {
                  flex: 1,
                  gap: 4,
                  justifyContent: 'space-between',
                  paddingHorizontal: 10,
                  height: 34,
                  borderRadius: 11,
                  backgroundColor: isOpen || active ? t.accent + '1c' : t.card,
                  borderWidth: 1,
                  borderColor: isOpen || active ? t.accent + '58' : t.line,
                },
              ]}
            >
              <Label
                size={12}
                strong={isOpen || active}
                color={isOpen || active ? t.accent : t.text}
                numberOfLines={1}
                style={fill}
              >
                {text}
              </Label>
              <AnimatedChevron open={isOpen} size={13} color={isOpen || active ? t.accent : t.muted} />
            </Tap>
          );
        })}
        {dirty && (
          <Tap
            label="Reset filters"
            onPress={() => {
              if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              update(defaultFilters);
              setOpen('');
            }}
            style={{
              width: 34,
              height: 34,
              borderRadius: 11,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: t.card,
              borderWidth: 1,
              borderColor: t.line,
            }}
          >
            <RotateCcw size={14} color={t.muted} />
          </Tap>
        )}
      </View>

      {!!open && entries[open]?.length > 0 && (
        <Enter axis="y" distance={-6} duration={200}>
          <Glass radius={14} style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
            {entries[open].map(([value, label, count], i) => {
              const selected = filters[open] === value;
              return (
                <Tap
                  key={value}
                  onPress={() => pick(open, value)}
                  style={[
                    row,
                    {
                      paddingVertical: 10,
                      paddingHorizontal: 10,
                      borderRadius: 10,
                      backgroundColor: selected ? t.accent + '18' : 'transparent',
                      borderTopWidth: i > 0 && !selected ? 0.5 : 0,
                      borderTopColor: t.line + '66',
                    },
                  ]}
                >
                  <Label strong={selected} size={13.5} color={selected ? t.accent : t.text} style={fill}>
                    {label}
                    {count != null ? `  ·  ${count}` : ''}
                  </Label>
                  {selected && <Check size={15} color={t.accent} />}
                </Tap>
              );
            })}
          </Glass>
        </Enter>
      )}
    </View>
  );
}
