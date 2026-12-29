// Counts that a page was opened: only which kind, never who opened it or which run, player or group it shows. See /privacy.
if (!navigator.globalPrivacyControl && navigator.doNotTrack !== '1') {
    const count = name => { fetch('/api/visits', { method: 'POST', body: name, credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).catch(() => {}) }
    count(location.pathname.split('/')[1] || 'home')
    for (const section of document.querySelectorAll('[data-system]')) section.querySelector('a.button')?.addEventListener('click', () => count(`get-${section.dataset.system}`))
}
