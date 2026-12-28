const sections = [...document.querySelectorAll('[data-system]')]

/** This visitor's system, or undefined. An iPad says it is a Mac, and Android says it is Linux. */
function system() {
    const agent = navigator.userAgent
    if (/Android|iPhone|iPad/.test(agent) || /Mac/.test(agent) && navigator.maxTouchPoints > 1) return
    return agent.match(/Windows|Mac|Linux/)?.[0].toLowerCase()
}

/** Fill in one system's newest version, or say why there is none. */
async function offer(section) {
    const name = section.querySelector('h2').firstChild.textContent.trim(), status = section.querySelector('[role=status]')
    try {
        let answer
        // The first of these that there is. Versions before the Windows installer only have the game by itself.
        for (const note of section.dataset.notes.split(' ')) { answer = await fetch(`/releases/${note}.json`); if (answer.status !== 404) break }
        if (answer.status === 404) return status.textContent = `The ${name} version isn’t out yet.`
        if (!answer.ok) throw new Error(`The server answered ${answer.status} for ${name}`)
        const { version, file, size } = JSON.parse((await answer.json()).payload)
        if (!version || !file || !size) throw new Error(`The ${name} version is incomplete`)
        section.querySelector('a').href = `/releases/${encodeURIComponent(file)}`
        section.querySelector('.download span').textContent = `Version ${version}, ${(size / 1e6).toFixed(1)} MB`
        section.querySelector('div').hidden = false
        status.hidden = true
    } catch (error) {
        console.error(error)
        status.textContent = `Couldn’t load the ${name} version. Reload the page to try again.`
    }
}

const mine = sections.find(s => s.dataset.system === system())
if (mine) {
    sections[0].before(mine)
    mine.after(Object.assign(document.createElement('p'), { className: 'others', textContent: 'On another computer? The other downloads are below.' }))
}
sections.forEach(offer)
