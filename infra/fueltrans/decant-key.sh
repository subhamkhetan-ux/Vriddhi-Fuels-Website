#!/usr/bin/env bash
# Save the decant project's SECRET key on this server, so the tank stock
# service (tank_stock/decant.py) keeps reading and writing the decant app's
# tables once they are for members' logins only (supabase/decant-schema.sql).
# Run as the ubuntu user, after infra/fueltrans/tank-stock-setup.sh, in a
# terminal (it asks for the key, hidden), e.g. from Oracle Cloud Shell:
#
#   ssh -t -i ~/.ssh/oracle_india ubuntu@SERVER_IP "cd ~/Vriddhi-Fuels-Website && git pull -q && bash infra/fueltrans/decant-key.sh"
#
# The key: Supabase → the DECANT project → Project Settings → API Keys →
# Secret keys (sb_secret_…). Saved owner-only (the runner user) in
# /opt/agents/tank-stock/decant-key, then checked with a read. Nothing to
# restart: the service reads it on its next request.
set -euo pipefail

HOME_DIR=/opt/agents/tank-stock
APP="$HOME_DIR/app"
VENV=/opt/agents/venv
FILE="$HOME_DIR/decant-key"

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run as the ubuntu user, not root (the script uses sudo where needed)."
[ -t 0 ] || die "Run it in a terminal (ssh -t …): it asks for the key."
sudo grep -q "def secret_key" "$APP/tank_stock/decant.py" 2>/dev/null \
  || die "The tank stock code here doesn't use a secret key yet: run infra/fueltrans/tank-stock-setup.sh first."

read -rsp "The decant project's secret key, sb_secret_… (hidden): " key; echo
[[ "$key" =~ ^sb_secret_[A-Za-z0-9_-]{20,}$ ]] \
  || die "That isn't a secret key (it starts with sb_secret_; not the publishable one); nothing saved."
printf '%s\n' "$key" | sudo install -m 600 -o runner -g runner /dev/stdin "$FILE"
unset key
echo "Saved (owner-only)."

echo "Checking it: reading the decant app's settings with it…"
cd /tmp && sudo -u runner -H env PYTHONPATH="$APP" TANK_STOCK_HOME="$HOME_DIR" "$VENV/bin/python" -c '
from tank_stock import decant
try:
    rows = decant._rest("GET", "dec_config?select=id&limit=1")
except decant.DecantError as e:
    raise SystemExit("It did not work: " + str(e))
print("It works: the decant cloud answered" + (" (its settings row is there)." if rows else ", but it has no settings row yet."))'
