# Working on Relay

Relay is an Electron desktop app (`src/main`, `src/renderer`) with an Expo Android app (`mobile`).

## Do not disturb the running app
The person asking may be using Relay right now, possibly to talk to you.
- Do not restart, close or update their Relay unless asked.
- Try things in a separate instance with its own profile: `npm run scenarios`.
- Their profile (chats, keys, settings) is private: read it only to diagnose what they reported, never change it.

## Before you say it is done
- `npm run check` (rebuilds generated files, lints, runs the tests).
- `npm run scenarios` when the interface changed; add a file to `scripts/scenarios` for a new flow worth keeping.
- Look at the screen. Screenshots of the scenarios are in the `relay-scenario-shots` folder of the system temp directory.

## Every surface
A change to a feature usually has to reach all of these, or you say which one it does not:
- Desktop: dark and light themes, narrow and wide windows, side panels open.
- Phone: `mobile/` and what `src/renderer/mobile.js` sends to it.
- Models: tools go to API and local models (`src/main/agent-tools.cjs`) and to Claude Code, Codex and the other
  harnesses (`src/main/relay-mcp.cjs`); the bridge in `src/main/ai.cjs` must allow the name.

## Rules
- No native `alert`, `confirm` or `prompt`: use `relayConfirm` or `showToast`.
- Secrets are stored with `safeStorage` and never reach a message, a tool result, history or a log. To get one from
  the user, open a private card (see `src/renderer/secret-card.js`).
- Do not hardcode what can be read or configured (models, limits, paths).
- Avoid animations that repaint all the time.
- Code, comments and interface text are in English.
- Generated files (`src/renderer/theme-light.css`, `mobile/visualsPage.js`, `mobile/linkMarks.js`) are not edited by hand.
- Large files (`ai.cjs`, `chat.js`): when you touch a part of them, consider moving it to its own file.
