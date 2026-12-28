<div align="center">

# Relay

**One window for every AI model, your code, your documents and the web.**

[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20Android-0078d4?style=flat-square)](#requirements)
[![Electron](https://img.shields.io/badge/Electron-45-47848f?style=flat-square)](https://www.electronjs.org)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)
[![Status](https://img.shields.io/badge/status-beta-orange?style=flat-square)](#status)

<img src="docs/images/split-browser.png" alt="Relay: an agent's steps in the chat, and the page it built open in the browser beside it" width="900">

</div>

Relay is a desktop workspace for AI models. Chat, write code, browse the web, write documents, spreadsheets and presentations, draw on a whiteboard, design in 3D and PCB layouts, and run a virtual machine, all in one tabbed window and with the model of your choice.

> The pictures in this file come from a separate demo instance of Relay with made-up conversations (see [Screenshots](#screenshots)).

## Contents

[Install](#install) · [Highlights](#highlights) · [Tour](#tour) · [Phone app](#phone-app) · [Add-ons](#add-ons) · [Requirements](#requirements) · [Run from source](#run-from-source) · [Project layout](#project-layout) · [Safety](#safety) · [Contributors](#contributors)

## Install

Install Relay on Windows with a single PowerShell command (downloads and extracts the latest release to `%LOCALAPPDATA%\Programs\Relay`, creates shortcuts, and launches Relay — no Node.js or Git required):

```powershell
irm https://raw.githubusercontent.com/Strix9322/Relay/main/install.ps1 | iex
```

Or download the Windows installer (`Relay-Setup-*.exe`) or portable archive (`Relay-win-x64.zip`) directly from [GitHub Releases](https://github.com/Strix9322/Relay/releases/latest).

## Highlights

| | |
|---|---|
| **Many models, one place** | Codex, Claude Code, Grok, Antigravity, DeepSeek, OpenRouter and other API providers, plus local models through Ollama. Switch model inside a conversation. |
| **Chat and Code modes** | Chat for conversation; Code for real work in a project folder, with a code editor, terminal and Git. Chat offers to move to Code when a request needs it. |
| **Agents with tools** | The agent edits files, runs commands, searches the web and uses the browser. Every step is listed, and you can open the full trajectory. |
| **Split view** | Put the chat beside a browser, a code editor or a whiteboard and watch the agent work in them. |
| **Built-in browser** | Every chat gets its own isolated browser session that the AI can read, click and type in, while you keep using yours. |
| **Documents, sheets and slides** | Built-in editors for documents, spreadsheets and presentations with familiar office shortcuts, autosave and an AI assistant beside the document. |
| **HTML presentations** | The AI writes a presentation as an HTML deck (animations, full screen, speaker notes) and turns it into an editable presentation or a .pptx on request; the HTML stays the source. |
| **Whiteboard, 3D and PCB** | A shared whiteboard the AI can see and draw on, a 3D design studio and a KiCad-style PCB editor. |
| **Virtual machine** | Optional VirtualBox machine with live screen, mouse and keyboard, which the AI can also drive. |
| **Subagents and connectors** | Helper agents work in parallel; you can open one beside the chat, give it follow-up instructions or stop it. MCP connectors extend what the AI can reach. |
| **Pictures, video and files** | Generate images (several at once), play videos inside the chat, and open files an answer links to, also outside the project folder. |
| **Voice** | Dictate messages (Whisper on your computer, or recognition by the chosen service) and talk in voice mode with Claude, Codex and Antigravity. |
| **Works while you wait** | Send messages while the agent works, let it wait for a background command, or have it schedule a later or repeating check. |
| **Your phone** | A companion app follows and drives the same chats from your phone. |
| **Add-ons** | Themes, styles and plugins from a built-in store or any GitHub folder. |
| **You stay in control** | Plan and Ask never change files, Review asks before each action, Auto works without asking. |

## Tour

### Home

All your sessions, projects, documents and attachments in one place, with tabs for sessions, 3D designs, documents, sheets, presentations and attachments.

<p align="center"><img src="docs/images/home.png" alt="The home page with recent sessions and projects" width="860"></p>

### Chat

A clean conversation view with Markdown, code blocks, token and context statistics, and a model picker for every message.

<p align="center"><img src="docs/images/chat.png" alt="A chat with a formatted answer" width="860"></p>

### Code mode and permissions

Code mode works in a project folder. The mode menu decides how much the agent may do on its own: **Plan** proposes, **Ask** only reads, **Review** asks before each change, **Auto** does not ask. Keys 1 to 4 choose a mode.

<p align="center"><img src="docs/images/mode-menu.png" alt="The mode menu with Plan, Ask, Review and Auto" width="860"></p>

<p align="center"><img src="docs/images/code.png" alt="A coding conversation with code in the answer" width="860"></p>

### An agent working with its tools

Each turn shows how long the agent worked and every step it took: searching the web, creating and editing files, using the browser, running commands (with their output) and keeping a task list.

<p align="center"><img src="docs/images/agent-tools.png" alt="An unfolded list of an agent's steps: web search, editor, browser and a test run" width="860"></p>

### Split view: chat beside the tools

The chat can sit beside the browser or the whiteboard, so you see what the agent sees.

<p align="center"><img src="docs/images/split-browser.png" alt="Chat beside the built-in browser" width="860"></p>

<p align="center"><img src="docs/images/split-whiteboard.png" alt="Chat beside the whiteboard" width="860"></p>

### Browser

A full browser with tabs, private tabs, downloads and developer tools. The AI uses its own isolated session per chat, so it never touches the page you are looking at.

<p align="center"><img src="docs/images/browser.png" alt="The built-in browser showing a local demo page" width="860"></p>

### Documents, spreadsheets and presentations

<p align="center"><img src="docs/images/document.png" alt="The document editor" width="860"></p>

<p align="center"><img src="docs/images/spreadsheet.png" alt="The spreadsheet editor" width="860"></p>

<p align="center"><img src="docs/images/presentation.png" alt="The presentation editor" width="860"></p>

### Whiteboard

Pen, highlighter, text, pictures, arrows and a growing set of shapes: rectangle, ellipse, diamond, triangle, rounded box, pill, hexagon, parallelogram, cylinder, cloud, star and speech bubble. The AI can read the board and draw on it too.

<p align="center"><img src="docs/images/whiteboard-shapes.png" alt="The whiteboard with all shapes" width="860"></p>

## Phone app

Relay Mobile is the companion app: the computer runs the model and owns the conversation, the phone shows it and sends to it.

- **Get it:** download `Relay-android-arm64.apk` from the [latest release](https://github.com/Strix9322/Relay/releases/latest). The app tells you when a newer one is out.
- **Pair it:** press the phone icon in Relay (`Ctrl+Shift+M`), choose Wi-Fi, Tailscale or Cloudflare and scan the QR code in the app.
- **Use it:** read answers as they are written, send messages with photos and files, dictate, pick the model, answer approvals and questions, watch subagents, and save the files and videos from a chat.

Details and limits: [mobile/README.md](mobile/README.md).

## Add-ons

**Settings → Add-ons** installs themes, styles and plugins from the store in [`addons/`](addons) or from any GitHub folder. Plugins run with the same access as Relay, so install only what you trust. To write one, see [addons/README.md](addons/README.md).

## Requirements

- Windows 10 or 11, or Linux x86_64 with X11 (Ubuntu 22.04 or newer and similar)
- Node.js 22 or newer to run from source
- Optional: VirtualBox for the virtual machine, Ollama for local models

## Install on Linux

```bash
curl -fsSL https://raw.githubusercontent.com/Strix9322/Relay/main/install.sh | bash
```

It downloads the newest Linux build into `~/.local/share/Relay` and adds Relay to the application menu. You can also download `Relay-linux-x64.AppImage` (make it executable and run it) or `Relay-linux-x64.tar.gz` from [GitHub Releases](https://github.com/Strix9322/Relay/releases).

What works differently on Linux: Computer Use needs an X11 session and `python3-xlib` + `python3-pil`; dictation builds whisper.cpp on first use (needs `cmake` and a C++ compiler); the virtual machine needs VirtualBox, and its live screen has no mouse. Windows-only: the PowerShell installer and the Windows keychain for API keys.

## Run from source

On Linux run **`./Relay.sh`** (installs the dependencies on the first run and starts Relay).

On Windows the quickest way is to double-click **`Relay.cmd`**: it installs the dependencies on the first run, offers to create a desktop shortcut (it asks once) and starts Relay. Or from a terminal:

```powershell
npm install
npm start
```

| Command | What it does |
|---|---|
| `npm start` | start Relay |
| `npm test` | run the unit tests |
| `npm run shots` | take the screenshots of this file from a separate demo instance |
| `npm run theme` | regenerate the light themes after changing colours in the style sheets |
| `npm run notices` | refresh `THIRD_PARTY_NOTICES.txt` (after `npm install` in `office-build` too) |
| `npm run dist` / `npm run dist:win` | build the Windows installer and zip into `dist/` |
| `npm run dist:linux` | build the Linux AppImage and tar.gz into `dist/` (build it on Linux: node-pty is compiled for the system) |

The document editors are bundled in `vendor/office`. Their source lives in `office-build`; rebuild the bundle there after changing it.

### Screenshots

`npm run shots` starts a second Relay with its own empty profile and a few made-up conversations (a trip plan, a Rust question, a weather dashboard built by an agent), drives it, and saves the pictures to `docs/images`. No real conversation, file or account is used.

## Project layout

```text
src/
  main/         main process: windows, AI turns, tools, browser, virtual machine (*.cjs)
    connectors/ MCP connector registry, OAuth and adapters
  renderer/     the interface: chat, tabs, editors, settings (*.js, *.css, index.html)
mobile/         Relay Mobile, the phone app (Expo / React Native)
addons/         the add-on store: themes, styles and plugins
vendor/         bundled third-party libraries and the built office editors
office-build/   source of the document, spreadsheet and presentation editors
logos/          provider and app logos
scripts/        generators (light themes, notices, screenshots)
test/           unit tests (node --test)
docs/images/    screenshots used in this file
```

## Safety

Relay lets AI models act on your computer.

- **Plan** and **Ask** do not change files. **Review** asks before each change or command. **Auto** edits files and runs commands without asking: use it only in folders you can restore.
- Text from web pages and files can try to mislead a model. Check what it wants to do.
- API keys are encrypted with the Windows keychain. Messages go to the provider you choose and may cost money.
- Importing browser cookies is optional and only starts when you ask for it.

Found a security problem? See [SECURITY.md](SECURITY.md).

## Contributors

<table>
  <tr>
    <td align="center"><a href="https://github.com/Strix9322"><b>Strix9322</b></a><br><sub>author and maintainer</sub></td>
    <td align="center"><a href="https://www.anthropic.com/claude"><b>Claude</b></a><br><sub>AI pair programmer (Anthropic)</sub></td>
  </tr>
</table>

## Status

Beta. Relay is in active development: Windows is the best tested platform, Linux (X11) is supported since v0.1.2.

## License

[MIT](LICENSE). Libraries: [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

Product names and logos belong to their owners and are used only to identify the services. Relay is not affiliated with or endorsed by them. The MIT license does not cover those logos.
