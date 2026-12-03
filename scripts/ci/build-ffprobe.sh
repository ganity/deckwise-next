#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
extra_flags=()
case "$(uname -s)" in
  Linux) platform=linux; jobs=$(nproc); executable=ffprobe ;;
  Darwin) platform=macos; jobs=$(sysctl -n hw.logicalcpu); executable=ffprobe ;;
  *_NT-*)
    [[ "${MSYSTEM:-}" == UCRT64 ]] || { echo 'Use the MSYS2 UCRT64 shell to build ffprobe.' >&2; exit 1; }
    platform=windows; jobs=$(nproc); executable=ffprobe.exe
    extra_flags=(--target-os=mingw32 --extra-ldflags=-static)
    ;;
  *) echo 'Use Linux, macOS or the MSYS2 UCRT64 shell to build ffprobe.' >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo 'Unsupported ffprobe build architecture.' >&2; exit 1 ;;
esac

destination="$root/.tools/ffprobe/$platform-$arch"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
cd "$build"

version=8.1.4
archive="ffmpeg-$version.tar.xz"
sha256=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
if [[ -f "$destination/$archive" ]]; then
  cp "$destination/$archive" .
else
  curl -fsSL --retry 3 --connect-timeout 15 --max-time 300 "https://ffmpeg.org/releases/$archive" -o "$archive"
fi
if [[ "$platform" == macos ]]; then
  printf '%s  %s\n' "$sha256" "$archive" | shasum -a 256 -c -
else
  printf '%s  %s\n' "$sha256" "$archive" | sha256sum -c -
fi
tar -xf "$archive"
cd "ffmpeg-$version"
# Keep built-in media readers and exclude optional libraries, network I/O and editing tools.
./configure --disable-autodetect --disable-network --disable-debug --disable-doc \
  --disable-x86asm --enable-small --disable-ffmpeg --disable-ffplay \
  --disable-avdevice --disable-avfilter --disable-swscale --disable-encoders --disable-muxers \
  "${extra_flags[@]}"
make -j"$jobs" "$executable"
./"$executable" -version
mkdir -p "$destination"
cp "$executable" COPYING.LGPLv2.1 ../"$archive" "$root/scripts/ci/build-ffprobe.sh" "$destination/"
