#!/usr/bin/env bash
# Build, sign and install PearOffice on the iPhone SE.
#
# The Mac Mini builds and signs (development, automatic signing through the
# build keychain, the same setup as pearlist/scripts/ios-dev-install.sh) and
# installs, since the iPhone is plugged into it.
#
# Usage: scripts/ios-dev-install.sh        SKIP_BUILD=1 reinstalls the last IPA
set -euo pipefail

MAC="${MAC_MINI_HOST:-Tims-Mac-mini.local}"
REMOTE="peerloomllc/pearoffice-build"
TEAM_ID="${TEAM_ID:-G79ALD29NA}"
KEYCHAIN="${KEYCHAIN_PATH:-~/Library/Keychains/buildkey.keychain}"
ARCHIVE=/tmp/PearOffice.xcarchive
EXPORT=/tmp/PearOffice-dev
DEVICE_UDID="${DEVICE_UDID:-00008030-0009714C2613402E}" # the iPhone SE
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The App Store Connect key lets Xcode make a development profile with Associated Domains.
if [ -f "$ROOT/scripts/.env" ]; then set -a; . "$ROOT/scripts/.env"; set +a; fi
ASC_AUTH="-authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8 -authenticationKeyID ${ASC_KEY_ID} -authenticationKeyIssuerID ${ASC_ISSUER_ID}"
RSYNC_PATH="/opt/homebrew/bin/rsync"

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  ssh -o BatchMode=yes -o ConnectTimeout=6 "$MAC" exit || { echo "cannot reach $MAC (locked?)" >&2; exit 1; }
  echo "==> sync"
  ssh -o BatchMode=yes "$MAC" "mkdir -p ~/$REMOTE/pearoffice ~/$REMOTE/peerloom-core"
  rsync -a --delete --rsync-path="$RSYNC_PATH" --exclude node_modules --exclude dist --exclude 'desktop/dist' --exclude 'desktop/build/resources' --exclude .git --exclude 'spikes/*/tmp' --exclude 'spikes/*/pack' --exclude '/ios' --exclude '/android' --exclude '/build' --exclude '/*.apk' --exclude '/*.aab' --exclude '/*.AppImage' --exclude '/*.deb' --exclude '/*.exe' --exclude '/*.dmg' --exclude '/*.ipa' --exclude '/*.sha256' --exclude '/*.blockmap' --exclude '/latest*.yml' "$ROOT/" "$MAC:$REMOTE/pearoffice/"
  rsync -a --delete --rsync-path="$RSYNC_PATH" --exclude node_modules --exclude .git "$ROOT/../peerloom-core/" "$MAC:$REMOTE/peerloom-core/"

  echo "==> install, bundle, prebuild, pods"
  ssh -o BatchMode=yes "$MAC" "zsh -lc 'set -e
    export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
    cd ~/$REMOTE/peerloom-core && npm install --no-audit --no-fund --silent
    cd ~/$REMOTE/pearoffice && npm install --no-audit --no-fund --silent
    npm run build:bare:ios >/dev/null && npm run build:ui:mobile >/dev/null
    CI=1 npx expo prebuild -p ios --no-install >/dev/null
    (cd ios && pod install >/dev/null)
  '"

  echo "==> archive and export (development signing)"
  ssh -o BatchMode=yes "$MAC" "bash -lc '
    set -euo pipefail
    cd ~/$REMOTE/pearoffice/ios
    security unlock-keychain -p \"\" $KEYCHAIN
    security list-keychains -s $KEYCHAIN ~/Library/Keychains/login.keychain-db /Library/Keychains/System.keychain
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k \"\" $KEYCHAIN >/dev/null 2>&1 || true
    XCODE_PATH=\$(printf %s \"\$PATH\" | sed \"s|/opt/homebrew/bin:||g; s|:/opt/homebrew/bin||g\")
    rm -rf $ARCHIVE $EXPORT
    PATH=\"\$XCODE_PATH\" xcodebuild -workspace PearOffice.xcworkspace -scheme PearOffice -configuration Release \
      -destination generic/platform=iOS -archivePath $ARCHIVE DEVELOPMENT_TEAM=$TEAM_ID CODE_SIGN_STYLE=Automatic \
      -allowProvisioningUpdates $ASC_AUTH archive 2>&1 | grep -E \"error:|ARCHIVE FAILED|ARCHIVE SUCCEEDED\" || true
    printf \"%s\" \"<?xml version=\\\"1.0\\\" encoding=\\\"UTF-8\\\"?><!DOCTYPE plist PUBLIC \\\"-//Apple//DTD PLIST 1.0//EN\\\" \\\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\\\"><plist version=\\\"1.0\\\"><dict><key>method</key><string>development</string><key>teamID</key><string>$TEAM_ID</string><key>signingStyle</key><string>automatic</string></dict></plist>\" > /tmp/PearOfficeExportDev.plist
    PATH=\"\$XCODE_PATH\" xcodebuild -exportArchive -archivePath $ARCHIVE -exportPath $EXPORT \
      -exportOptionsPlist /tmp/PearOfficeExportDev.plist OTHER_CODE_SIGN_FLAGS=\"--keychain $KEYCHAIN\" 2>&1 | tail -2
    ls $EXPORT/PearOffice.ipa
  '"
fi

echo "==> install on the iPhone ($DEVICE_UDID)"
ssh -o BatchMode=yes "$MAC" "set -o pipefail; xcrun devicectl device install app --device $DEVICE_UDID $EXPORT/PearOffice.ipa 2>&1 | tail -3"
ssh -o BatchMode=yes "$MAC" "xcrun devicectl device process launch --device $DEVICE_UDID com.pearoffice 2>&1 | tail -1" || true
echo "done (tap the PearOffice icon if it did not open)"
