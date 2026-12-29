#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes"
javac --release 8 -encoding UTF-8 -d "$tmp/classes" \
  app/src/main/java/net/pawprint/p1/{LabelSpec,MaintenanceLog,TagUpdates,UpdateDownload,ApkIdentity,TemplateFile,ShelfFiles,AiModel,AiRelay,PrinterLink}.java \
  tests/{LabelSpecTest,MaintenanceLogTest,TagUpdatesTest,UpdateDownloadTest,ApkIdentityTest,TemplateFileTest,ShelfFilesTest,AiRelayTest,PrinterLinkTest}.java
java -cp "$tmp/classes" net.pawprint.p1.AiRelayTest
java -cp "$tmp/classes" net.pawprint.p1.PrinterLinkTest
java -cp "$tmp/classes" net.pawprint.p1.LabelSpecTest
java -cp "$tmp/classes" net.pawprint.p1.MaintenanceLogTest "$tmp"
java -cp "$tmp/classes" net.pawprint.p1.TagUpdatesTest
java -cp "$tmp/classes" net.pawprint.p1.UpdateDownloadTest
java -cp "$tmp/classes" net.pawprint.p1.ApkIdentityTest
java -cp "$tmp/classes" net.pawprint.p1.TemplateFileTest
java -cp "$tmp/classes" net.pawprint.p1.ShelfFilesTest "$tmp"
if [[ -z "${NODE_PATH:-}" ]]; then
  npm install --prefix "$tmp" --no-audit --no-fund --ignore-scripts playwright@1.55.1 jsqr@1.4.0 @zxing/library@0.21.3
  "$tmp/node_modules/.bin/playwright" install chromium --only-shell
  export NODE_PATH="$tmp/node_modules"
fi
node tests/ai-ops.cjs
node tests/gap.cjs
node tests/gap-ui.cjs
node tests/studio.cjs
node tests/symbols.cjs
node tests/canvas.cjs
node tests/creative.cjs
node tests/workspace.cjs
