#!/bin/bash
# hidden.sh COMMAND...: run a game window off screen on Hyprland, one at a time, so tests never interrupt the
# desktop or each other. Fails if the window appeared anywhere else. AIM_TIMEOUT is in seconds.
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$UID} AIM_APP_ID=aimbench-hidden
export HYPRLAND_INSTANCE_SIGNATURE=$(ls -t $XDG_RUNTIME_DIR/hypr | head -1)
[ -n "$WAYLAND_DISPLAY" ] || export WAYLAND_DISPLAY=$(basename $(ls $XDG_RUNTIME_DIR/wayland-? | head -1))
exec 9> $XDG_RUNTIME_DIR/aimbench.lock; flock 9
# 1890x1020 pixels whatever the desktop's scale, which changes when the monitor is switched off.
size=$(hyprctl monitors -j | jq -r '.[0].scale as $s | "\(1890 / $s | round), \(1020 / $s | round)"')
rule() { hyprctl eval 'hl.window_rule({ name = "aimbench_hidden", enabled = '$1', match = { class = "^aimbench-hidden$" }, workspace = "special:aimbench silent", no_initial_focus = true, float = true, size = { '"$size"' } })' > /dev/null; }
rule true; trap 'rule false' EXIT
timeout ${AIM_TIMEOUT:-60} "$@" 9>&- & pid=$!
seen=
while kill -0 $pid 2> /dev/null; do
    at=$(hyprctl clients -j | jq -r '.[] | select(.class == "aimbench-hidden") | .workspace.name' | sort -u | xargs)
    [ -z "$at" ] || seen=$at
    [ -z "$at" ] || [ "$at" = special:aimbench ] || { echo "window appeared on workspace $at, stopping" >&2; kill $pid; exit 3; }
    sleep .2
done
wait $pid; code=$?
echo "window workspace: ${seen:-none seen}" >&2
exit $code
