#!/usr/bin/env bash
# Save the IOCL SDMS Pro login on this server, for the tank stock service
# (tank_stock/sdms.py): our own TT's receipt acknowledged in SDMS Pro as its
# "IOCL ACK4 …" message goes, and the Tank stock page's "Check open indents".
# Run as the ubuntu user, after infra/fueltrans/tank-stock-setup.sh, in a
# terminal (it asks for the password, hidden), e.g. from Oracle Cloud Shell:
#
#   ssh -t -i ~/.ssh/oracle_india ubuntu@SERVER_IP "cd ~/Vriddhi-Fuels-Website && git pull -q && bash infra/fueltrans/sdms-login.sh"
#
# Saved owner-only (the runner user) in /opt/agents/tank-stock/sdms-login.json,
# then checked: it logs in and reads the open indents (read-only).
set -euo pipefail

HOME_DIR=/opt/agents/tank-stock
APP="$HOME_DIR/app"
VENV=/opt/agents/venv
FILE="$HOME_DIR/sdms-login.json"

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run as the ubuntu user, not root (the script uses sudo where needed)."
[ -t 0 ] || die "Run it in a terminal (ssh -t …): it asks for the password."
sudo test -f "$APP/tank_stock/sdms.py" || die "The tank stock code here has no SDMS Pro part yet: run infra/fueltrans/tank-stock-setup.sh first."

read -rp "RO SAP code (SDMS Pro's username, 6 digits): " sd_user
[[ "$sd_user" =~ ^[0-9]{6}$ ]] || die "That isn't a 6-digit SAP code; nothing saved."
read -rsp "SDMS Pro password (hidden): " sd_pass; echo
[ -n "$sd_pass" ] || die "No password given; nothing saved."
SD_USER="$sd_user" SD_PASS="$sd_pass" python3 -c '
import json, os
print(json.dumps({"user": os.environ["SD_USER"], "password": os.environ["SD_PASS"]}))' \
  | sudo install -m 600 -o runner -g runner /dev/stdin "$FILE"
unset sd_pass
echo "Saved (owner-only)."

echo "Checking it: logging in to SDMS Pro and reading the open indents (read-only)…"
out="$(cd /tmp && sudo -u runner -H env PYTHONPATH="$APP" SDMS_LOGIN_FILE="$FILE" "$VENV/bin/python" -m tank_stock.sdms indents || true)"
printf '%s' "$out" | python3 -c '
import json, sys
try:
    r = json.loads(sys.stdin.read().strip().splitlines()[-1])
except (ValueError, IndexError):
    print("It stopped without an answer: send me the lines above."); sys.exit(1)
if not r.get("ok"):
    print("It did not work: " + str(r.get("error"))); sys.exit(1)
rows = (r.get("indents") or {}).get("rows") or []
print(f"It works: logged in, {len(rows)} open indent(s) read.")
print("Our own TT is now acknowledged in SDMS Pro as its ACK message goes; the Tank stock page can check open indents.")'
