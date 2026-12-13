#!/bin/sh
# Build (or rebuild) ~/Applications/Asthra.app, the click-to-start launcher.
# Re-run this if you move the asthra folder or copy it to another Mac.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Applications/Asthra.app"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/launcher.applescript" <<SCRIPT
try
	do shell script quoted form of "$DIR/launch.sh"
on error msg
	display alert "Asthra could not start" message msg as critical
end try
SCRIPT
mkdir -p "$HOME/Applications"
rm -rf "$APP"
osacompile -o "$APP" "$TMP/launcher.applescript"

mkdir "$TMP/Focus.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$DIR/static/icon-1024.png" --out "$TMP/Focus.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$DIR/static/icon-1024.png" --out "$TMP/Focus.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$TMP/Focus.iconset" -o "$APP/Contents/Resources/applet.icns"
rm -f "$APP/Contents/Resources/Assets.car"
/usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string local.asthra.launcher" "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier local.asthra.launcher" "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" 2>/dev/null
touch "$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
echo "Built $APP"
