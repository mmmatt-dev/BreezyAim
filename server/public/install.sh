#!/bin/sh
# Install or update BreezyAim on Linux, for this user only. It needs no root.
#
#   curl -fsSL https://breezyaim.mmmattaus.workers.dev/install.sh | sh
#   sh install.sh               from the unpacked download, install that instead
#   sh install.sh --uninstall   take it off again. Runs and settings stay in ~/.local/share/breezyaim
set -eu

site=${BREEZYAIM_SITE:-https://breezyaim.mmmattaus.workers.dev}

stop() { echo "BreezyAim: $*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

refresh() {
    if has update-desktop-database; then update-desktop-database "$data/applications" 2>/dev/null || :; fi
    if has update-mime-database && [ -d "$data/mime" ]; then update-mime-database "$data/mime" 2>/dev/null || :; fi
    if has gtk-update-icon-cache; then gtk-update-icon-cache -qtf "$data/icons/hicolor" 2>/dev/null || :; fi
}

# Put the game and its icon in $temp.
download() {
    has curl || stop 'Install curl first'
    has sha256sum || stop 'Install sha256sum first'
    note=$(curl -fsSL "$site/releases/linux.json") || stop "Couldn't find the latest version. Try again later"
    file=$(printf %s "$note" | grep -o 'BreezyAim-[0-9][0-9.]*-linux-x64\.tar\.gz' | head -n 1) || stop 'The latest version is unreadable'
    sum=$(printf %s "$note" | sed -n 's/.*sha256[^0-9a-f]*\([0-9a-f]\{64\}\).*/\1/p')
    [ -n "$sum" ] || stop 'The latest version is unreadable'
    echo "Downloading $file"
    curl -fL --progress-bar "$site/releases/$file" -o "$temp/game.tar.gz" || stop "Couldn't download the game"
    echo "$sum  $temp/game.tar.gz" | sha256sum -c - >/dev/null 2>&1 || stop 'The download arrived damaged. Try again'
    tar -xzf "$temp/game.tar.gz" -C "$temp"
}

install_game() {
    [ "$(uname -s) $(uname -m)" = 'Linux x86_64' ] || stop 'This version is for 64-bit Intel and AMD computers with Linux'
    grep -q avx2 /proc/cpuinfo || stop 'This processor is too old for the game'
    temp=$(mktemp -d)
    trap 'rm -rf "$temp"' EXIT
    # Piped into a shell, the script has no folder of its own.
    here=$(dirname "$0")
    if [ "$(basename "$0")" = install.sh ] && [ -f "$here/BreezyAim" ]; then cp "$here/BreezyAim" "$here/breezyaim.png" "$here/LICENSE" "$here/THIRD-PARTY-NOTICES.md" "$temp"; else download; fi
    chmod 755 "$temp/BreezyAim"
    if ! version=$("$temp/BreezyAim" version 2>"$temp/said"); then
        cat "$temp/said" >&2
        stop 'The game needs newer or missing system libraries: glibc 2.38, vulkan, wayland-client, xkbcommon and asound'
    fi
    mkdir -p "$bin" "$data/applications" "$data/mime/packages" "$data/icons/hicolor/256x256/apps"
    # Through a new file, because the game may be running.
    cp "$temp/BreezyAim" "$bin/.breezyaim.new"
    mv -f "$bin/.breezyaim.new" "$bin/breezyaim"
    cp "$temp/breezyaim.png" "$data/icons/hicolor/256x256/apps/breezyaim.png"
    mkdir -p "$notices"
    # Versions up to 0.2.4 came without them.
    for name in LICENSE THIRD-PARTY-NOTICES.md; do if [ -f "$temp/$name" ]; then cp "$temp/$name" "$notices"; fi; done
    # The ID matches this file's name, so that the desktop gives the window the right icon.
    cat > "$entry" <<END
[Desktop Entry]
Type=Application
Name=BreezyAim
Comment=Practise mouse tracking
Exec=env AIM_APP_ID=breezyaim "$bin/breezyaim" open %u
Icon=breezyaim
Categories=Game;
MimeType=x-scheme-handler/breezyaim;application/x-breezyaim-replay;
StartupNotify=false
END
    # Replays and scenario groups that players send each other.
    cat > "$kind" <<END
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-breezyaim-replay">
    <comment>BreezyAim file</comment>
    <icon name="breezyaim"/>
    <glob pattern="*.breezy"/>
  </mime-type>
</mime-info>
END
    refresh
    if has xdg-mime; then xdg-mime default breezyaim.desktop x-scheme-handler/breezyaim application/x-breezyaim-replay 2>/dev/null || :; fi
    echo "Installed BreezyAim $version. Open it from your apps, or run $bin/breezyaim"
}

main() {
    [ "$(id -u)" != 0 ] || stop 'Run this as yourself, without sudo'
    data=${XDG_DATA_HOME:-$HOME/.local/share}
    bin=$HOME/.local/bin
    entry=$data/applications/breezyaim.desktop
    kind=$data/mime/packages/breezyaim.xml
    notices=$data/doc/breezyaim
    case "$bin" in *[\"\`\$\\%]*) stop "Can't install into $bin because of the signs in its name" ;; esac
    case "${1:-}" in
        '') install_game ;;
        --uninstall)
            rm -f "$bin/breezyaim" "$bin/.breezyaim.old" "$entry" "$kind" "$data/icons/hicolor/256x256/apps/breezyaim.png" "$notices/LICENSE" "$notices/THIRD-PARTY-NOTICES.md"
            rmdir "$notices" 2>/dev/null || :
            refresh
            echo "Uninstalled BreezyAim. Your runs and settings are still in $data" ;;
        *) stop 'Use install.sh, or install.sh --uninstall' ;;
    esac
}

# At the end, so that half a download does nothing.
main "$@"
