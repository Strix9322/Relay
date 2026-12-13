# Relay Mobile

React Native client for Android and iOS, built with Expo SDK 58. The computer runs the model and owns the conversation.

## Run locally

1. For remote access, install cloudflared on the desktop and make it available on PATH or in ~/.local/bin. Install root dependencies with npm ci and start Relay from the repository root with npm start.
2. In mobile, run nvm use, npm ci and npm start. Use an Expo Go build compatible with SDK 58 on the same network and scan the development QR. Alternatively, run npm run android with the Android SDK or npm run ios on macOS with Xcode.
3. In desktop Relay, select the phone icon or press Ctrl+Shift+M and choose Wi-Fi only for a local connection or Wi-Fi + Cloudflare for remote access. Scan the second QR inside Relay Mobile within two minutes. The panel closes automatically after pairing. Reopen it to see connection details.
4. Click Disconnect in the phone panel to revoke access and stop the tunnel. After restarting the phone app, disconnect the previous pairing and generate another QR.

## Scope

Wi-Fi only opens a temporary listener on a private IPv4 address. LAN messages use NaCl secretbox with a QR-provided key. In combined mode the phone tries LAN first and falls back to a temporary Cloudflare Quick Tunnel. The tunnel uses TLS terminated by Cloudflare without the LAN encryption layer. The QR is a one-use credential, so keep it private. The reconnect key stays in phone memory. A paired phone can switch sessions, create sessions, select models and submit or stop prompts. The active session and model are shared with the desktop. Requests use the desktop agent mode and can incur costs. In Auto the agent can execute commands and edit files without confirmation.

Chats searches sessions by title or project. The model icon in the composer opens the provider list. Usage shows the desktop ledger for 24 hours, 7 days or 30 days. Settings can follow the desktop theme or select one of 15 palettes. Liquid Glass and animations can be disabled. Incognito sessions are excluded and sharing pauses while an incognito session is active. The client shows text from the last 40 history entries, truncated to 24,000 characters each, live replies and expandable progress. It accepts plain messages up to 4,000 characters. Slash commands are treated as plain text. Attachments and direct terminal controls are unavailable on mobile.

Run npx expo export --platform all to check both JS bundles. From the repository root run node --test test/mobile.test.cjs for the local protocol tests.
