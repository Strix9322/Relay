import React, { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Enter, Glass, Label, Tap, haptic, row, useTheme } from './ui';

// What the AI waits for from the user: permission for a command or a change (the same card as on the desktop above the message
// box), and answers to the questions it asks. The decision goes back to the computer, so a reply does not stand still.
export function ApprovalCard({ approval, act }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setSent(false);
    setOpen(false);
  }, [approval?.id]);
  if (!approval) return null;
  const kind = String(approval.title || '').replace(/^Approve\s+/i, '');
  const title = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Action';
  const code = approval.kind === 'code-mode';
  const details = approval.diff || approval.preview;
  const first = String(approval.preview || '').split('\n')[0].trim().slice(0, 140);
  const decide = (allowed) => {
    if (sent) return;
    haptic(allowed ? 'success' : 'warning');
    setSent(true);
    act({ type: 'approve', id: approval.id, allowed });
  };
  return (
    <Enter axis="y" distance={8} duration={220} style={{ marginBottom: 8 }}>
      <Glass radius={16} solid style={{ padding: 12, gap: 10, borderWidth: 0.6, borderColor: t.accent + '66' }}>
        <View style={{ gap: 3 }}>
          <Label strong size={14} color={t.accent}>
            {code ? 'Switch to Code mode?' : 'Approval needed'}
          </Label>
          <Label size={14}>
            <Label strong size={14}>
              {title}
            </Label>
            {first ? ' · ' + first : ''}
          </Label>
          {!!approval.subject && (
            <Label muted size={12} numberOfLines={2}>
              {approval.subject}
            </Label>
          )}
        </View>
        {!!details && (
          <Tap onPress={() => setOpen((value) => !value)}>
            <Label muted size={12.5}>
              {open ? 'Hide details' : 'Details'}
            </Label>
          </Tap>
        )}
        {open && !!details && (
          <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled>
            <Label selectable size={12} style={{ fontFamily: 'monospace', lineHeight: 17 }}>
              {details}
            </Label>
          </ScrollView>
        )}
        <View style={[row, { gap: 10, justifyContent: 'flex-end' }]}>
          <Tap
            disabled={sent}
            onPress={() => decide(false)}
            style={{ paddingVertical: 10, paddingHorizontal: 18, borderRadius: 12, borderWidth: 0.6, borderColor: t.line }}
          >
            <Label strong size={14} color={t.danger}>
              Deny
            </Label>
          </Tap>
          <Tap
            disabled={sent}
            onPress={() => decide(true)}
            style={{ paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12, backgroundColor: sent ? t.disabled : t.accent }}
          >
            <Label strong size={14} color={t.ink}>
              {code ? 'Accept' : 'Allow'}
            </Label>
          </Tap>
        </View>
      </Glass>
    </Enter>
  );
}

export function QuestionCard({ question, act }) {
  const t = useTheme();
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState({});
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setIndex(0);
    setPicked({});
    setSent(false);
  }, [question?.id]);
  if (!question?.questions?.length) return null;
  const total = question.questions.length;
  const current = question.questions[Math.min(index, total - 1)];
  const chosen = picked[current.question] || [];
  const choose = (label) =>
    setPicked((previous) => {
      const have = previous[current.question] || [];
      const next = current.multi ? (have.includes(label) ? have.filter((value) => value !== label) : [...have, label]) : [label];
      return { ...previous, [current.question]: next };
    });
  const send = (skipped) => {
    if (sent) return;
    haptic('success');
    setSent(true);
    if (skipped) return act({ type: 'answer', id: question.id, skipped: true });
    const answers = {};
    for (const [text, values] of Object.entries(picked)) if (values.length) answers[text] = question.questions.find((item) => item.question === text)?.multi ? values : values[0];
    act(Object.keys(answers).length ? { type: 'answer', id: question.id, answers } : { type: 'answer', id: question.id, skipped: true });
  };
  const last = index >= total - 1;
  return (
    <Enter axis="y" distance={8} duration={220} style={{ marginBottom: 8 }}>
      <Glass radius={16} solid style={{ padding: 12, gap: 10, borderWidth: 0.6, borderColor: t.accent + '66' }}>
        <View style={[row, { gap: 8 }]}>
          <Label strong size={14} style={{ flex: 1 }}>
            {current.question}
          </Label>
          {total > 1 && (
            <Label muted size={12}>
              {index + 1} / {total}
            </Label>
          )}
        </View>
        <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
          <View style={{ gap: 8 }}>
            {current.options.map((option, i) => {
              const on = chosen.includes(option.label);
              return (
                <Tap
                  key={i}
                  onPress={() => choose(option.label)}
                  style={{ padding: 11, borderRadius: 13, borderWidth: 0.8, borderColor: on ? t.accent : t.line, backgroundColor: on ? t.accent + '1c' : 'transparent', gap: 2 }}
                >
                  <Label strong size={14} color={on ? t.accent : t.text}>
                    {i + 1}. {option.label}
                  </Label>
                  {!!option.description && (
                    <Label muted size={12.5}>
                      {option.description}
                    </Label>
                  )}
                </Tap>
              );
            })}
          </View>
        </ScrollView>
        <View style={[row, { gap: 10, justifyContent: 'space-between' }]}>
          <Tap disabled={sent} onPress={() => send(true)} style={{ paddingVertical: 10, paddingHorizontal: 6 }}>
            <Label muted size={14}>
              Skip
            </Label>
          </Tap>
          <View style={[row, { gap: 8 }]}>
            {index > 0 && (
              <Tap onPress={() => setIndex(index - 1)} style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, borderWidth: 0.6, borderColor: t.line }}>
                <Label size={14}>Back</Label>
              </Tap>
            )}
            <Tap
              disabled={sent}
              onPress={() => (last ? send(false) : setIndex(index + 1))}
              style={{ paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12, backgroundColor: sent ? t.disabled : t.accent }}
            >
              <Label strong size={14} color={t.ink}>
                {last ? 'Send' : 'Next'}
              </Label>
            </Tap>
          </View>
        </View>
      </Glass>
    </Enter>
  );
}
