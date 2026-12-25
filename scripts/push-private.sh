#!/bin/sh
# Push every branch and tag to GitHub, but only if the repository there is private.
# Changes nothing else: it never creates a repository or alters who can see it.
set -eu
cd "$(dirname "$0")/.."
seen="$(gh repo view --json nameWithOwner,visibility -q '.nameWithOwner + " " + .visibility')"
case "$seen" in
  *" PRIVATE") ;;
  *)
    echo "Stopped: $seen. Nothing was pushed."
    echo "Make it private first: GitHub, Settings, General, Danger Zone, Change visibility."
    exit 1
    ;;
esac
if [ -n "$(git status --porcelain)" ]; then
  echo "Stopped: some changes are not committed. Nothing was pushed."
  exit 1
fi
git push origin --all
git push origin --tags
echo "Pushed to $seen."
