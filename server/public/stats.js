// The number under the pointer, or under the arrow keys, on each chart.
for (const plot of document.querySelectorAll('.plot')) {
    const days = plot.dataset.days.split(','), values = plot.dataset.values.split(',').map(Number), svg = plot.querySelector('svg')
    const line = Object.assign(document.createElement('div'), { className: 'at', hidden: true }), tip = Object.assign(document.createElement('div'), { className: 'tip', hidden: true })
    const value = document.createElement('strong'), day = document.createElement('span')
    tip.append(value, day)
    plot.append(line, tip)
    let at = days.length - 1
    const show = i => {
        at = Math.min(Math.max(i, 0), days.length - 1)
        const outer = plot.getBoundingClientRect(), box = svg.getBoundingClientRect(), x = box.left - outer.left + at / (days.length - 1) * box.width
        value.textContent = `${values[at].toLocaleString()} ${plot.dataset.what.toLowerCase()}`
        day.textContent = new Date(days[at]).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
        line.hidden = tip.hidden = false
        Object.assign(line.style, { left: `${x}px`, top: `${box.top - outer.top}px`, height: `${box.height}px` })
        line.style.setProperty('--up', `${100 - values[at] / plot.dataset.high * 100}%`)
        tip.style.top = `${box.top - outer.top}px`
        tip.style.left = `${x + 12 + tip.offsetWidth > outer.width ? x - 12 - tip.offsetWidth : x + 12}px`
    }
    const hide = () => { line.hidden = tip.hidden = true }
    plot.addEventListener('pointermove', event => { const box = svg.getBoundingClientRect(); show(Math.round((event.clientX - box.left) / box.width * (days.length - 1))) })
    plot.addEventListener('pointerleave', hide)
    plot.addEventListener('focus', () => show(at))
    plot.addEventListener('blur', hide)
    plot.addEventListener('keydown', event => {
        const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: days.length - 1 }[event.key]
        if (to === undefined) return
        event.preventDefault()
        show(to)
    })
}
