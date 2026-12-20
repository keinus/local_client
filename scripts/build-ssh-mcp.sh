#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Linux x86_64"
out="$PWD/dist/ssh-mcp"
cache="$HOME/.cache/privatearchive-ssh-build"
mkdir -p "$out" "$cache"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
fetch() {
  local file="$cache/${1##*/}"
  if ! echo "$2  $file" | sha256sum -c --status; then
    curl -fsSL --retry 3 "$1" -o "$file"
    echo "$2  $file" | sha256sum -c
  fi
}
publish() {
  local file="$1-linux-x64.tar.gz"
  (cd "$out" && sha256sum "$file" > "$file.sha256")
}
fetch https://github.com/crowbett/codegraph/releases/download/v0.1.2/codegraph-0.1.2-linux-amd64.tar.gz 42b25ebfcd5055dee1ba95313fbc97a4be2716c3d243e05122ba5fdd5ee2dd55
cp "$cache/codegraph-0.1.2-linux-amd64.tar.gz" "$out/crowbett-linux-x64.tar.gz"
publish crowbett

python=cpython-3.13.18%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz
fetch "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/$python" ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7
tar xf "$cache/$python" -C "$stage"
commit=063f872a0110748cc5fb6c322cb0bf6ec8a783af
fetch "https://github.com/oraios/serena/archive/$commit.zip" 8c3bdec4a9d7b1e2de38934e2b9c0ad0d890e674eafbf195d96df70adc294d18
"$stage/python/bin/python3" -m pip install --no-compile --disable-pip-version-check "$cache/$commit.zip"
node=node-v24.15.0-linux-x64.tar.xz
fetch "https://nodejs.org/dist/v24.15.0/$node" 472655581fb851559730c48763e0c9d3bc25975c59d518003fc0849d3e4ba0f6
mkdir "$stage/node" "$stage/lsp"
tar xf "$cache/$node" -C "$stage/node" --strip-components=1
cp resources/mcp/serena/lsp/package*.json "$stage/lsp/"
PATH="$stage/node/bin:$PATH" "$stage/node/bin/npm" ci --prefix "$stage/lsp" --ignore-scripts --no-audit --no-fund --omit=optional
sed 's/"node" \/ "node.exe"/"node" \/ "bin" \/ "node"/;s/root \/ "runtime"/root \/ "python" \/ "bin"/' resources/mcp/serena/run_serena.py > "$stage/run_serena.py"
tar -C "$stage" -czf "$out/serena-linux-x64.tar.gz" python node/bin/node node/LICENSE lsp run_serena.py
publish serena
