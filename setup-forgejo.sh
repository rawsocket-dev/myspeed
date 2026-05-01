#!/usr/bin/env bash
# Idempotent setup for hosting this repo on Forgejo at git.fiber.house.
#
# Creates the repo via the Forgejo API (if missing), wires up the local
# git remote, and pushes master. After the first push, the .forgejo/
# workflows trigger automatically:
#   - ci.yml runs on every push and PR
#   - release.yml builds and pushes the image to git.fiber.house/seitz/myspeed
#
# Requires the FORGEJO_TOKEN env var (Forgejo access token with `write:repository`
# scope, generated at https://git.fiber.house/user/settings/applications).

set -euo pipefail

FORGEJO_HOST="${FORGEJO_HOST:-git.fiber.house}"
FORGEJO_SSH_HOST="${FORGEJO_SSH_HOST:-forgejo1.fiber.house}"
OWNER="${OWNER:-seitz}"
REPO="${REPO:-myspeed}"

if [[ -z "${FORGEJO_TOKEN:-}" ]]; then
  echo "error: FORGEJO_TOKEN is not set." >&2
  echo "Generate a token at https://${FORGEJO_HOST}/user/settings/applications" >&2
  echo "(scope: write:repository), then export FORGEJO_TOKEN=<token>." >&2
  exit 2
fi

# 1. Ensure the repo exists on Forgejo.
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: token ${FORGEJO_TOKEN}" \
  "https://${FORGEJO_HOST}/api/v1/repos/${OWNER}/${REPO}")

if [[ "$status" == "404" ]]; then
  echo "Repo ${OWNER}/${REPO} not found; creating..."
  curl -fsS -X POST \
    -H "Authorization: token ${FORGEJO_TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{\"name\":\"${REPO}\",\"private\":true,\"default_branch\":\"master\",\"auto_init\":false}" \
    "https://${FORGEJO_HOST}/api/v1/user/repos" > /dev/null
  echo "Created https://${FORGEJO_HOST}/${OWNER}/${REPO}"
elif [[ "$status" == "200" ]]; then
  echo "Repo ${OWNER}/${REPO} already exists, skipping create."
else
  echo "error: unexpected status ${status} when checking repo existence" >&2
  exit 1
fi

# 2. Wire up the local git remote (if not already pointed at Forgejo).
remote_url="git@${FORGEJO_SSH_HOST}:${OWNER}/${REPO}.git"
if git remote get-url origin > /dev/null 2>&1; then
  current=$(git remote get-url origin)
  if [[ "$current" != "$remote_url" ]]; then
    echo "Updating origin: $current -> $remote_url"
    git remote set-url origin "$remote_url"
  else
    echo "origin already points at $remote_url"
  fi
else
  echo "Adding origin: $remote_url"
  git remote add origin "$remote_url"
fi

# 3. Push.
branch=$(git branch --show-current)
echo "Pushing $branch -> origin/$branch ..."
git push -u origin "$branch"

cat <<EOF

Done.
- Repo:     https://${FORGEJO_HOST}/${OWNER}/${REPO}
- Actions:  https://${FORGEJO_HOST}/${OWNER}/${REPO}/actions
- Packages: https://${FORGEJO_HOST}/${OWNER}/-/packages

If the workflows don't appear in the Actions tab within a minute, check
that the runner is online at https://${FORGEJO_HOST}/-/admin/actions/runners
and that Actions are enabled for the repo (Settings → Actions → "Enabled").

To pull the published image elsewhere:
  echo \$FORGEJO_TOKEN | docker login ${FORGEJO_HOST} -u ${OWNER} --password-stdin
  docker pull ${FORGEJO_HOST}/${OWNER}/${REPO}:latest
EOF
