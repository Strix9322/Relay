#!/usr/bin/env bash
# Relay one-line Linux installer:
#   curl -fsSL https://raw.githubusercontent.com/Strix9322/Relay/main/install.sh | bash
# Downloads the newest release that has a Linux build, unpacks it into ~/.local/share/Relay and adds a menu entry.
set -euo pipefail

REPO="Strix9322/Relay"
ASSET="Relay-linux-x64.tar.gz"
INSTALL_DIR="${RELAY_INSTALL_DIR:-$HOME/.local/share/Relay}"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="$HOME/.local/share/applications"

say() { printf '\033[36m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || fail "This installer is for Linux. On Windows use install.ps1."
[ "$(uname -m)" = "x86_64" ] || fail "Only x86_64 Linux builds are published."
command -v curl >/dev/null || fail "curl is needed."
command -v tar >/dev/null || fail "tar is needed."

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
if [ -n "${RELAY_ARCHIVE:-}" ]; then
  cp "$RELAY_ARCHIVE" "$TMP/relay.tar.gz"   # a local archive (for testing)
else
say "Looking for the newest Linux build of Relay..."
# The newest release (also a pre-release) that carries the Linux archive.
URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=20" \
  | grep -o "\"browser_download_url\": *\"[^\"]*/$ASSET\"" | head -n 1 | sed 's/.*: *"\(.*\)"/\1/')" || true
[ -n "${URL:-}" ] || fail "No release with $ASSET was found at github.com/$REPO/releases."

say "Downloading $URL"
curl -fSL --retry 3 --progress-bar "$URL" -o "$TMP/relay.tar.gz"
fi

say "Installing into $INSTALL_DIR"
rm -rf "$INSTALL_DIR"; mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPS_DIR"
tar -xzf "$TMP/relay.tar.gz" -C "$INSTALL_DIR" --strip-components=1
[ -x "$INSTALL_DIR/relay" ] || fail "The archive does not contain the relay program."

# Ubuntu 24.04 and newer restrict unprivileged user namespaces; Chromium's sandbox then needs a flag unless the helper is setuid.
FLAGS=""
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = "1" ] && [ ! -u "$INSTALL_DIR/chrome-sandbox" ]; then
  FLAGS="--no-sandbox"
  say "Your system restricts user namespaces, so Relay starts with --no-sandbox."
fi

ICON="$INSTALL_DIR/resources/app/logos/relay.png"; [ -f "$ICON" ] || ICON="$INSTALL_DIR/logos/relay.png"
printf '#!/bin/sh\nexec "%s/relay" %s "$@"\n' "$INSTALL_DIR" "$FLAGS" > "$BIN_DIR/relay"; chmod +x "$BIN_DIR/relay"
cat > "$APPS_DIR/relay.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Relay
Comment=A desktop workspace for AI models
Exec=$BIN_DIR/relay
Icon=$ICON
Terminal=false
Categories=Development;
StartupWMClass=relay
DESKTOP
command -v update-desktop-database >/dev/null && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true

say "Relay is installed. Start it from the application menu or run: relay"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) say "Add $BIN_DIR to your PATH to start it with the command 'relay'." ;; esac
