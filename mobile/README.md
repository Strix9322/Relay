# Relay Mobile

The phone companion of [Relay](../README.md), built with Expo SDK 58 and React Native. The computer runs the model and owns the conversation; the phone shows it and sends to it.

## Install

Android: download `Relay-android-arm64.apk` from the [latest release](https://github.com/Strix9322/Relay/releases/latest). The app tells you when a newer version is out. There is no published iOS build; run it from source on macOS.

## Pair with the computer

1. In desktop Relay select the phone icon (or press `Ctrl+Shift+M`).
2. Choose how to connect:
   - **Wi-Fi only:** phone and computer on the same network.
   - **Tailscale:** both signed in to your Tailscale network.
   - **Wi-Fi + Cloudflare:** for access from anywhere. Relay uses a temporary Quick Tunnel (and downloads `cloudflared` if it is missing), or your own tunnel if you saved its host and token in the panel.
3. Scan the QR code in Relay Mobile within two minutes.

**Disconnect** in the phone panel revokes access. The reconnect key stays in the phone's memory only, so after restarting the phone app disconnect the old pairing and scan a new code.

## What you can do

- Follow answers as they are written, with progress steps, formatting, charts, math and interactive visuals.
- Send messages, also while the agent works, with photos and files (up to 50 files, 50 MB together).
- Dictate: the computer turns the recording into text.
- The app opens on your chats, grouped by what they need from you. Without a connection it shows the list saved last time and offers to reconnect.
- Switch, search, rename, delete and start chats; hold a chat to favorite or delete it; choose the model, effort and folder.
- Answer approvals and questions, and stop a reply.
- See subagents, read their reports, stop them or send them a follow-up.
- Open the files an answer made or linked to, play videos and save them to the phone (up to 60 MB each).
- Check usage and limits, and choose the theme.

## Limits and safety

- 3D designs, the editors, the browser and the terminal are on the computer only.
- The phone shows the last 40 messages of a chat.
- Incognito chats are never shared, and sharing pauses while one is open.
- Messages from the phone run in the desktop's current agent mode and can cost money. In **Auto** the agent runs commands and edits files without asking.
- On Wi-Fi, messages are encrypted with a key from the QR code (NaCl secretbox). A Cloudflare connection uses TLS that ends at Cloudflare, without that extra layer. The QR code is a one-use credential, so keep it private.

## Run from source

1. In the repository root run `npm ci`, then `npm start`.
2. In `mobile/` run `nvm use`, `npm ci` and `npm start`, then scan the development QR code with an Expo Go build for SDK 58 on the same network. Or run `npm run android` (Android SDK) or `npm run ios` (macOS with Xcode).

`npx expo export --platform all` checks both JavaScript bundles. From the repository root, `node --test test/mobile.test.cjs` runs the protocol tests.
