#!/bin/sh
# Stops the wasmvoice helper and removes it all: its login service and ~/.wasmvoice-helper.
#   sh ~/.wasmvoice-helper/uninstall.sh
set -u

dir=$HOME/.wasmvoice-helper
case $(uname -s) in
  Darwin)
    launchctl bootout "gui/$(id -u)/com.wasmvoice.helper" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/com.wasmvoice.helper.plist"
    ;;
  Linux)
    unit=$HOME/.config/systemd/user/wasmvoice-helper.service
    if [ -f "$unit" ]; then
      systemctl --user disable --now wasmvoice-helper.service 2>/dev/null || true
      rm -f "$unit"
      systemctl --user daemon-reload 2>/dev/null || true
    fi
    ;;
esac
# A helper started with nohup (no systemd).
if [ -f "$dir/helper.pid" ]; then kill "$(cat "$dir/helper.pid")" 2>/dev/null || true; fi
rm -rf "$dir"
echo "The helper is removed."
