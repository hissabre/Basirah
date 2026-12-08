# usage: push_result.sh <file> ; ajoute le fichier à la branche khutbah-results (avec reprise en cas de conflit)
set -e
F=$1; [ -e "$F" ] || exit 0
REPO=https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}
for i in 1 2 3 4 5 6 7 8; do
  rm -rf /tmp/kr && (git clone -q -b khutbah-results --depth 1 $REPO /tmp/kr 2>/dev/null || (mkdir -p /tmp/kr && cd /tmp/kr && git init -q -b khutbah-results))
  cp -r "$F" /tmp/kr/ && cd /tmp/kr && git add -A && git -c user.name=ci -c user.email=ci@x commit -qm "$(basename $F)" || exit 0
  git push -q $REPO khutbah-results && exit 0
  cd - >/dev/null; sleep $((RANDOM % 20 + 5))
done
