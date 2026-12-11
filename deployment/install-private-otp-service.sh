#!/usr/bin/env bash
# Install a persistent, isolated OTP test service; never the public Plesk app.
set -euo pipefail
if [[ $EUID != 0 || $# != 2 ]]; then
  echo 'Usage: sudo bash deployment/install-private-otp-service.sh /opt/periyar-otp-test NON_ROOT_USER' >&2
  exit 1
fi
checkout=$(realpath -- "$1")
account=$2
node_bin=/opt/plesk/node/24/bin/node
if [[ "$checkout" != /opt/periyar-otp-test || ! "$account" =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]]; then
  echo 'Use the dedicated /opt/periyar-otp-test checkout and a non-root service user.' >&2
  exit 1
fi
if [[ $(id -u "$account") == 0 || ! -x "$node_bin" || ! -f "$checkout/.env" || ! -f "$checkout/scripts/startPrivateOtpTest.js" ]]; then
  echo 'Non-root user, Plesk Node 24, test .env and test server are required.' >&2
  exit 1
fi
# The Node loader reads the separate checkout's .env. Validate before installing.
runuser -u "$account" -- "$node_bin" --input-type=module -e "import '$checkout/src/config/env.js'; import { stagingConfigValid } from '$checkout/src/services/stagingOtpPolicy.js'; if (!stagingConfigValid()) { console.error('Invalid private test configuration'); process.exit(1); }"
unit=$(mktemp)
trap 'rm -f "$unit"' EXIT
cat > "$unit" <<UNIT
[Unit]
Description=Periyar Taxi isolated private OTP test API
After=network.target mariadb.service mysql.service
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
User=$account
WorkingDirectory=$checkout
ExecStart=$node_bin $checkout/scripts/startPrivateOtpTest.js
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
install -o root -g root -m 0644 "$unit" /etc/systemd/system/periyar-otp-test.service
systemctl daemon-reload
systemctl enable periyar-otp-test.service
systemctl restart periyar-otp-test.service
systemctl --no-pager status periyar-otp-test.service
