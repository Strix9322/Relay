import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import appMeta from './app.json';

const REPO = 'Strix9322/Relay';
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const INITIAL_DELAY_MS = 4000;
const DISMISS_KEY = 'relay.update.dismissed.v1';

export const APP_VERSION = Constants.expoConfig?.version || appMeta?.expo?.version || '0.1.8';

function parseSemver(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const parts = clean.split('.').map((n) => parseInt(n, 10));
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

function isNewer(remote, local) {
  const r = parseSemver(remote);
  const l = parseSemver(local);
  if (!r || !l) return false;
  for (let i = 0; i < 3; i++) {
    if (r[i] !== l[i]) return r[i] > l[i];
  }
  return false;
}

export function useUpdater() {
  const [state, setState] = useState({
    currentVersion: APP_VERSION,
    latestVersion: '',
    tag: '',
    available: false,
    checking: false,
    notes: '',
    apkUrl: '',
    releaseUrl: `https://github.com/${REPO}/releases/latest`,
    publishedAt: '',
    error: '',
    dismissedTag: '',
  });
  const etagRef = useRef('');
  const checkingRef = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(DISMISS_KEY)
      .then((tag) => {
        if (tag) setState((prev) => ({ ...prev, dismissedTag: tag }));
      })
      .catch(() => {});
  }, []);

  const check = useCallback(async (manual = false) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    if (manual) setState((prev) => ({ ...prev, checking: true, error: '' }));
    try {
      const headers = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Relay-Mobile-Updater',
        ...(!manual && etagRef.current ? { 'If-None-Match': etagRef.current } : {}),
      };
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers });
      if (res.status === 304) {
        setState((prev) => ({ ...prev, checking: false }));
        return;
      }
      if (!res.ok) throw new Error(`GitHub ${res.status}`);
      const nextEtag = res.headers?.get?.('etag');
      if (nextEtag) etagRef.current = nextEtag;
      const data = await res.json();
      const tag = String(data?.tag_name || '').trim();
      const latestVersion = tag.replace(/^v/i, '');
      const assets = Array.isArray(data?.assets) ? data.assets : [];
      const apkAsset =
        assets.find((a) => /android.*\.apk$/i.test(a?.name || '')) ||
        assets.find((a) => /\.apk$/i.test(a?.name || ''));
      const available = Boolean(latestVersion && isNewer(latestVersion, APP_VERSION));
      setState((prev) => ({
        ...prev,
        latestVersion,
        tag,
        available,
        checking: false,
        notes: String(data?.body || '').trim(),
        apkUrl: apkAsset?.browser_download_url || '',
        releaseUrl: data?.html_url || prev.releaseUrl,
        publishedAt: String(data?.published_at || ''),
        error: '',
      }));
    } catch (e) {
      setState((prev) => ({
        ...prev,
        checking: false,
        error: manual ? String(e?.message || 'Update check failed') : prev.error,
      }));
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const init = setTimeout(() => void check(false), INITIAL_DELAY_MS);
    const interval = setInterval(() => void check(false), CHECK_INTERVAL_MS);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check(false);
    });
    return () => {
      clearTimeout(init);
      clearInterval(interval);
      sub.remove();
    };
  }, [check]);

  const dismiss = useCallback((tag) => {
    const clean = String(tag || '').trim();
    if (!clean) return;
    setState((prev) => ({ ...prev, dismissedTag: clean }));
    AsyncStorage.setItem(DISMISS_KEY, clean).catch(() => {});
  }, []);

  const install = useCallback(() => {
    const url = state.apkUrl || state.releaseUrl;
    if (url) void Linking.openURL(url);
  }, [state.apkUrl, state.releaseUrl]);

  return {
    ...state,
    showBadge: state.available && state.tag !== state.dismissedTag,
    check,
    dismiss,
    install,
  };
}
