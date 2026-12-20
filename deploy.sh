#!/bin/bash
# Deploy repo files to live locations. Usage: ./deploy.sh [--restart]
# Without --restart, files are copied but services keep running old code
# until restarted. Bridge restart resets its poll loop (cooldown state
# is persisted, so a restart cannot break a rate-limit cooldown).
set -euo pipefail
cd "$(dirname "$0")"
cp bridge/adsb-web-bridge.py ~/adsb-web-bridge.py
cp proxy/liveatc-proxy.py proxy/transcribe.py proxy/callsign_match.py ~/
cp ADS-B-README.md ~/ADS-B-README.md
sudo cp html/gmap.html html/script.js html/planeObject.js html/liveatc.js html/modern.html html/modern.css html/modern.js html/plusone.js html/route.js html/autotune.js /usr/share/dump1090-mutability/html/
sudo cp html/config.js /etc/dump1090-mutability/config.js
sudo cp systemd/adsb-web-bridge.service systemd/liveatc-proxy.service /etc/systemd/system/
sudo mkdir -p /etc/systemd/system/adsb-web-bridge.service.d /etc/systemd/system/dump1090-mutability.service.d
sudo cp systemd/adsb-web-bridge-preserve-runtime.conf /etc/systemd/system/adsb-web-bridge.service.d/preserve-runtime.conf
sudo cp systemd/dump1090-mutability-override.conf /etc/systemd/system/dump1090-mutability.service.d/override.conf
sudo cp config/lighttpd.conf /etc/lighttpd/lighttpd.conf
sudo cp config/dump1090-mutability.default /etc/default/dump1090-mutability
sudo cp config/99-adsb-dump1090.rules /etc/udev/rules.d/
sudo cp config/blacklist-rtl-sdr.conf /etc/modprobe.d/
cp desktop/adsb-map.desktop ~/Desktop/adsb-map.desktop
chmod +x ~/Desktop/adsb-map.desktop
sudo systemctl daemon-reload
if [ "${1:-}" = "--restart" ]; then
  sudo systemctl restart adsb-web-bridge liveatc-proxy lighttpd
  echo "deployed and services restarted"
else
  echo "deployed (services NOT restarted; use --restart to apply code changes)"
fi
