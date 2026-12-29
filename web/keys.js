// Keys as the game knows them. The replay viewer uses this too.

/** X11's names for keys, which the game uses everywhere. Characters are their own. */
const KEYSYMS = {
    Backspace: 0xff08, Tab: 0xff09, Enter: 0xff0d, Escape: 0xff1b, Home: 0xff50, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53,
    ArrowDown: 0xff54, PageUp: 0xff55, PageDown: 0xff56, End: 0xff57, Insert: 0xff63, Delete: 0xffff, CapsLock: 0xffe5,
}
const BY_CODE = {
    ShiftLeft: 0xffe1, ShiftRight: 0xffe2, ControlLeft: 0xffe3, ControlRight: 0xffe4, AltLeft: 0xffe9, AltRight: 0xffea, MetaLeft: 0xffeb,
    MetaRight: 0xffec, NumpadEnter: 0xff8d,
}

export function keysym(e) {
    if (BY_CODE[e.code]) return BY_CODE[e.code]
    if (/^Numpad\d$/.test(e.code) && /^\d$/.test(e.key)) return 0xffb0 + Number(e.key)
    if (/^F\d+$/.test(e.key)) return 0xffbd + Number(e.key.slice(1))
    if (KEYSYMS[e.key]) return KEYSYMS[e.key]
    // Shortcuts are letters. On a layout without Latin ones, go by where they are on QWERTY.
    if (e.key.length === 1 && e.key.charCodeAt(0) < 256) return e.key.toLowerCase().charCodeAt(0)
    if (/^Key[A-Z]$/.test(e.code)) return e.code.toLowerCase().charCodeAt(3)
    return 0
}
