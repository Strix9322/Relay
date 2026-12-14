// The phone reaches the computer over the local network or Tailscale with ws:// addresses. Android blocks plain (not TLS) connections in a
// release build unless the app allows them. What goes over them is encrypted and authenticated by Relay itself (see wire.js), so the
// connection is allowed here; without this the phone never gets an answer and only shows "Reconnecting".
const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withCleartext(config) {
  return withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application) application.$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });
};
