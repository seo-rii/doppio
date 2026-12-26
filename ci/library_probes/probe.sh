#!/usr/bin/env bash
# Pass the immutable built checkout and a fresh temporary result directory.
set -euo pipefail
root=$(realpath "$1")
base=$(realpath "$(dirname "$0")")
out=$(realpath "$2")
runner="$root/build/release-cli/console/runner.js"
test -f "$runner"
test -z "$(ls -A "$out")"
export LC_ALL=C.UTF-8 TZ=UTC
cd "$out"
mkdir -p empty
git -C "$root" rev-parse HEAD > revision
node --version > node-version
sha256sum "$runner" "$root/vendor/java_home/lib/doppio.jar" "$root/vendor/java_home/lib/rt.jar" > runtime.sha256
(cd "$base"; sha256sum probe.sh $(find negative src -name '*.java' | sort)) > inputs.sha256
run() {
  local label=$1 rc=0; shift
  printf '%q ' "$@" > "$label.command"
  printf '\n' >> "$label.command"
  timeout 60s "$@" > "$label.stdout" 2> "$label.stderr" || rc=$?
  echo "$rc" > "$label.exit"
  echo "$label exit=$rc"
  head -c 410 "$label.stdout"
  head -c 390 "$label.stderr"
}
for release in 21 25; do
  jdk=$(node -p "require('$root/build/java-compatibility-toolchains/toolchains.json').toolchains.find(t=>t.feature===$release).home")
  mkdir -p "$out/$release"/{mods,negative}
  cd "$out/$release"
  "$jdk/bin/java" -version > jdk-version 2>&1
  javac=("$jdk/bin/javac" -J-XX:-UsePerfData --release "$release" -encoding UTF-8 -proc:none -g -parameters -classpath "$out/empty")
  run compile "${javac[@]}" --module-source-path "$base/src" -d mods --module probe.lib,probe.observer,probe.app
  test "$(cat compile.exit)" = 0
  find mods -name '*.class' -print0 | sort -z | xargs -0 sha256sum > classes.sha256
  run negative-compile "${javac[@]}" -XDrawDiagnostics --module-path mods -d negative \
    "$base/src/probe.observer/module-info.java" "$base/src/probe.observer/probe/observer/Observer.java" \
    "$base/negative/probe/observer/BadAccess.java"
  run native "$jdk/bin/java" -XX:-UsePerfData -Xverify:all --module-path mods -m probe.app/probe.app.Main
  run node-module node --no-deprecation "$runner" --module-path mods -m probe.app/probe.app.Main
  run node-classpath node --no-deprecation "$runner" -cp mods/probe.app:mods/probe.lib:mods/probe.observer probe.app.Main
  sha256sum -c classes.sha256 > classes-after
done
cd "$out"
(cd "$base"; sha256sum -c "$out/inputs.sha256") > inputs-after
sha256sum -c runtime.sha256 > runtime-after
test "$(git -C "$root" rev-parse HEAD)" = "$(cat revision)"
