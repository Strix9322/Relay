#!/usr/bin/env bash
# Starts Relay from source on Linux (the counterpart of Relay.cmd): installs the dependencies on the first run.
cd "$(dirname "$0")" || exit 1
if [ ! -x node_modules/.bin/electron ]; then
  command -v npm >/dev/null || { echo "Relay needs Node.js 22 or newer to start from source. Install it from https://nodejs.org and run this file again."; exit 1; }
  echo "Installing Relay's dependencies, this takes a minute..."
  npm install || { echo "The installation failed."; exit 1; }
fi
exec ./node_modules/.bin/electron . "$@"
