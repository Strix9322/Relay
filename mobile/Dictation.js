import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing } from 'react-native';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import Mic from 'lucide-react-native/icons/mic';
import CircleStop from 'lucide-react-native/icons/circle-stop';
import { Tap } from './ui';

// The microphone next to Send: tap to record, tap again to stop. The recording goes to the computer, which writes it out
// with the chat's harness (Codex or Antigravity, else another one that hears audio, else Groq Whisper), and the text
// lands in the message field.
export default function DictateButton({ t, relay, onText, disabled }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [state, setState] = useState('idle'); // idle | recording | working
  const started = useRef(0);
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (state !== 'recording' || !t.motion) return pulse.setValue(1);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.45, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [state, t.motion, pulse]);

  async function start() {
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) throw Error('Allow Relay to use the microphone in Android settings to dictate.');
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    started.current = Date.now();
    setState('recording');
  }

  async function stop() {
    setState('working');
    try {
      await recorder.stop();
    } finally {
      setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
    // A tap that was a slip records nothing worth sending.
    if (Date.now() - started.current < 700 || !recorder.uri) return setState('idle');
    try {
      const text = await relay.dictate(recorder.uri);
      if (text) onText(text);
    } finally {
      setState('idle');
    }
  }

  const press = () => {
    if (state === 'working') return;
    (state === 'recording' ? stop() : start()).catch((error) => {
      setState('idle');
      relay.fail(error?.message || 'Dictation failed.');
    });
  };

  const recording = state === 'recording';
  return (
    <Tap
      label={recording ? 'Stop dictation' : state === 'working' ? 'Writing out the recording' : 'Dictate'}
      haptic="light"
      hitSlop={4}
      disabled={(disabled && !recording) || state === 'working'}
      onPress={press}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: recording ? 'rgba(255, 93, 93, 0.16)' : t.line,
        borderWidth: recording ? 1.5 : 0,
        borderColor: recording ? 'rgba(255, 93, 93, 0.45)' : 'transparent',
      }}
    >
      {state === 'working' ? (
        <ActivityIndicator size="small" color={t.muted} />
      ) : recording ? (
        <Animated.View style={{ opacity: pulse }}>
          <CircleStop size={20} color="#ff5d5d" strokeWidth={2.2} />
        </Animated.View>
      ) : (
        <Mic size={21} color={t.text} strokeWidth={2} />
      )}
    </Tap>
  );
}
