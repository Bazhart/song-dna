#!/bin/zsh
# Builds SongDNA.app (a menu-bar app). Needs Xcode Command Line Tools (swiftc). No downloads.
set -e
cd "$(dirname "$0")"
PROJECT_DIR="$(cd .. && pwd)"
APP="SongDNA.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
# the default SDK can be newer than the compiler; pick one the compiler understands
SDK="${SONGDNA_SDK:-/Library/Developer/CommandLineTools/SDKs/MacOSX15.5.sdk}"
[ -d "$SDK" ] || SDK="$(xcrun --show-sdk-path)"
swiftc -O -swift-version 5 -sdk "$SDK" main.swift -o "$APP/Contents/MacOS/SongDNA"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Song DNA</string>
  <key>CFBundleIdentifier</key><string>local.songdna.menubar</string>
  <key>CFBundleExecutable</key><string>SongDNA</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
  <key>SongDNAProjectDir</key><string>${PROJECT_DIR}</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
echo "Built $(pwd)/$APP"
