# Relay add-ons

This folder is the built-in add-on store of Relay (Settings → Add-ons). Relay reads `index.json` from the `main`
branch of this repository on GitHub and downloads the add-ons it lists.

## Kinds

| Type | What it is | Files |
| --- | --- | --- |
| `theme` | A color theme, shown under Appearance → Theme | none, four colors in the manifest (CSS optional) |
| `style` | CSS that changes how Relay looks | `styles` |
| `plugin` | JavaScript that adds features | `scripts` (and `styles`) |

## An add-on

A folder with `relay-addon.json`:

```json
{
  "id": "my-addon",
  "type": "plugin",
  "name": "My Add-on",
  "version": "1.0.0",
  "description": "What it does, in one sentence.",
  "author": "you",
  "icon": "puzzle-piece",
  "scripts": ["main.js"],
  "styles": ["style.css"],
  "files": ["logo.png"]
}
```

- `id`: lowercase letters, digits and dashes. `icon`: a [Phosphor](https://phosphoricons.com) icon name.
- A theme has `"theme": { "light": false, "tones": { "paper": "#0f1a24", "ink": "#d6e6f2", "accent": "#4fb3d9", "accentInk": "#0f1a24" } }`.
  Relay draws the whole app from these four colors. Extra theme CSS should start with `:root[data-addon-theme='<id>']`.
- Files are relative to the folder: `.js`, `.css`, `.json`, images, fonts, `.md`, `.txt`, at most 40 files, 2 MB each.

Install any folder by pasting its GitHub address in Settings → Add-ons → Install from GitHub. A folder with an
`index.json` like this one is added as a whole store.

## Plugin API

```js
RelayAddons.define('my-addon', (relay) => {
  relay.button({ icon: 'lightning', title: 'Do it', onClick: () => relay.toast('Hi') });
  relay.command('hello', 'Say hello', (args) => relay.chat.insert('Hello ' + args));
  relay.css('.chat-message.user { border-radius: 4px; }');
  return () => { /* runs when the plugin is turned off */ };
});
```

| Member | |
| --- | --- |
| `relay.css(text)` | Adds CSS while the plugin runs |
| `relay.button({ icon, title, onClick })` | A button in the input box toolbar |
| `relay.command(name, description, run)` | A `/name` command in the input box |
| `relay.toast(message)` | A notification |
| `relay.chat.send(text)` / `insert(text)` / `prompt` | Send, insert into or read/write the input box |
| `relay.chat.messages()` / `title()` | The open chat |
| `relay.observe(selector, fn)` | Runs `fn` for every matching element, also ones added later |
| `relay.on(event, fn)` | A window event, removed when the plugin stops |
| `relay.storage.get(key, fallback)` / `set(key, value)` | Saved settings of the plugin |
| `relay.file(name)` | The address of a file of the add-on |
| `relay.onDispose(fn)` | Cleanup when the plugin is turned off |

Everything registered through `relay` is removed when the plugin is turned off. Plugins run inside Relay with the
same access as Relay, so users are warned before installing one.

## Listing an add-on here

Add its folder and an entry in `index.json` (`id`, `type`, `name`, `version`, `description`, `author`, `icon`, `path`,
`tags`, and `theme` for themes). An entry can point to another repository with `"repo": "owner/repo"` and `"ref"`.
Raise `version` in both places when you change an add-on, so installed copies offer the update.
