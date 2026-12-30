// A small log of what went wrong, shown in Settings so it can be copied and sent.
// Keys are never written to it.
import { settings } from './core.js';

const STORE = 'stp_diag';
const MAX = 60;

let entries = [];
try {
    entries = JSON.parse(localStorage.getItem(STORE)) || [];
} catch { /* no storage: the log lives until the page closes */ }

function clean(value) {
    let text = value instanceof Error ? value.message : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const s = settings();
    for (const key of [s.elevenKey, s.openaiKey]) if (key) text = text.split(key).join('[key]');
    return text
        .replace(/\b(sk[-_]|pst-)[\w-]{8,}/g, '[key]')
        .replace(/(bearer\s+|[?&](?:key|token|api_key)=)[^\s&"']+/gi, '$1[key]')
        .replace(/data:[^\s"']{60,}/g, 'data:…')
        .slice(0, 400);
}

export function diag(area, message) {
    try {
        const time = new Date().toLocaleString('fr-FR');
        entries.push(`[${time}] ${area}: ${clean(message)}`);
        entries = entries.slice(-MAX);
        localStorage.setItem(STORE, JSON.stringify(entries));
    } catch { /* logging must never break the phone */ }
}

export function clearDiag() {
    entries = [];
    try {
        localStorage.removeItem(STORE);
    } catch { /* nothing stored */ }
}

let version = '?';
fetch(new URL('../manifest.json', import.meta.url)).then(r => r.json()).then(m => (version = m.version)).catch(() => {});

export function diagReport() {
    const s = settings();
    return [
        `=== Phone & PC ${version} ===`,
        `Voice: ${s.voiceModel} | ElevenLabs key: ${s.elevenKey ? 'set' : 'MISSING'} | ambient volume: ${s.ambienceVolume}%`,
        `Photos: ${s.images ? s.imageProvider : 'off'} | automatic: ${s.imageAuto}`,
        `Browser: ${navigator.userAgent}`,
        '',
        entries.length ? [...entries].reverse().join('\n') : 'No errors recorded.',
    ].join('\n');
}

/** Everything the extension already reports to the console ends up in the log too. */
for (const level of ['warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
        original(...args);
        if (String(args[0]).startsWith('[Phone]')) diag(level === 'error' ? 'Error' : 'Warning', args.map(a => clean(a)).join(' ').replace('[Phone] ', ''));
    };
}
globalThis.addEventListener?.('unhandledrejection', e => {
    if (String(e.reason?.stack ?? '').includes(new URL('.', import.meta.url).pathname)) diag('Crash', e.reason);
});
