#!/usr/bin/env bash
# Use isolated rules and a demo project. No production credentials are needed.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
run=$(mktemp -d)
cd "$run"
sed 's/REPLACE_WITH_OWNER_UID/owner/g' "$repo/rules/storage.rules.example" >storage.rules
# Test-only card rules, never published.
node - "$repo/rules/database.fragment.json" >database.rules.json <<'NODE'
const rules = JSON.parse(require('fs').readFileSync(process.argv[2],'utf8').replaceAll('REPLACE_WITH_OWNER_UID','owner'));
const owner = "auth != null && auth.uid == 'owner' && auth.token.email_verified == true";
rules.cards = {'.read':owner,'.write':owner};
console.log(JSON.stringify({rules}));
NODE
cat >firebase.json <<'JSON'
{"database":{"rules":"database.rules.json"},"storage":{"rules":"storage.rules"},"emulators":{"database":{"host":"127.0.0.1","port":19000},"storage":{"host":"127.0.0.1","port":19199},"ui":{"enabled":false},"singleProjectMode":true}}
JSON
export NOTE_REPO="$repo"
cp "$repo/tests/emulator/permissions.cjs" .
firebase emulators:exec --only database,storage --project demo-note-attachments 'env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy node permissions.cjs'
