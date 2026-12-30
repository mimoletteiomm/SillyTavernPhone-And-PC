// Voice messages with ElevenLabs, with ambient sounds under the voice.
// Nothing is generated (or spent) until ▶ is pressed, and everything generated is
// kept in this browser so replaying is free.
import { changed, liveItems, people, persona, saveSettings, saveState, settings, state, userName } from './core.js';
import { diag } from './diag.js';
import { navigate } from './ui/state.js';
import { esc, norm } from './util.js';

const API = 'https://api.elevenlabs.io/v1';
const MODELS = [['eleven_v4', 'v4 (newest, most expressive)'], ['eleven_v4_turbo', 'v4 Turbo (newest, faster)'], ['eleven_multilingual_v2', 'Multilingual v2 (quality)'], ['eleven_flash_v2_5', 'Flash v2.5 (cheaper)'], ['eleven_v3', 'v3 (more expressive)']];
const MAX_SOUNDS = 3;

// ---------------------------------------------------------------- storage

let dbPromise = null;
function db() {
    dbPromise ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('stp_voice', 1);
        req.onupgradeneeded = () => {
            req.result.createObjectStore('speech');
            req.result.createObjectStore('sounds', { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
            dbPromise = null;
            reject(req.error);
        };
    });
    return dbPromise;
}

async function idb(store, mode, run) {
    const d = await db();
    return new Promise((resolve, reject) => {
        const req = run(d.transaction(store, mode).objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

let library = null;
async function reloadLibrary() {
    library = await idb('sounds', 'readonly', s => s.getAll());
    library.sort((a, b) => a.name.localeCompare(b.name));
    return library;
}

/** Sounds already made that this character can reuse, for the prompt. */
export function soundNames(contact) {
    if (!library) reloadLibrary().catch(() => {});
    return (library ?? []).filter(s => !s.owner || s.owner === norm(contact)).map(s => s.name).slice(0, 25);
}

// ---------------------------------------------------------------- sounds

const soundName = x => String(x).toLowerCase().replace(/[|"<>]/g, '').trim().slice(0, 60);
export const soundList = value => [...new Set(String(value ?? '').split(/[,;]/).map(soundName).filter(Boolean))].slice(0, MAX_SOUNDS);

// People and pets belong to one character; weather and places can be shared.
const isPrivate = name => !/crowd|chatter|cafe|café|restaurant|bar\b|street|office|school/.test(name)
    && /baby|child|kid|dog|cat\b|puppy|voice|talk|someone|mom|mother|dad|father|brother|sister|friend|laugh|cry|snor|shout/.test(name);

// ---------------------------------------------------------------- ElevenLabs

async function call(path, body) {
    const key = settings().elevenKey;
    if (!key) throw new Error('Add your ElevenLabs key first (Settings → Voice messages).');
    const res = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'xi-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(`ElevenLabs (${res.status}): ${data?.detail?.message ?? data?.detail?.status ?? 'request refused'}`);
    }
    return res;
}

const audio = async (path, body) => (await call(path, body)).blob();

async function speech(voice, text) {
    const model = settings().voiceModel;
    const key = `${voice}|${model}|${text}`;
    let blob = await idb('speech', 'readonly', s => s.get(key));
    if (!blob) {
        blob = await audio(`/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, { text, model_id: model });
        await idb('speech', 'readwrite', s => s.put(blob, key));
    }
    return blob;
}

async function makeSound(name, owner, volume = 100) {
    const blob = await audio('/sound-generation', { text: `${name}, ambient background sound`, duration_seconds: 8, loop: true });
    const record = { key: `${owner}|${name}`, name, owner, volume, blob };
    await idb('sounds', 'readwrite', s => s.put(record));
    await reloadLibrary();
    return record;
}

async function sound(name, contact) {
    const list = library ?? await reloadLibrary();
    const bot = norm(contact);
    return list.find(s => s.name === name && s.owner === bot)
        ?? list.find(s => s.name === name && !s.owner)
        ?? makeSound(name, isPrivate(name) ? bot : '');
}

// ---------------------------------------------------------------- emotion

/** The words without the [emotion] tags: what is shown on screen. */
export const plain = text => String(text ?? '').replace(/\[[^\]\n]{1,40}\]/g, '').replace(/[ \t]{2,}/g, ' ').trim();

const actsTags = () => /^eleven_v[34]/.test(settings().voiceModel);
const bare = text => plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** What is sent to the voice. Older messages get their tags added once. */
async function spokenText(it, who) {
    const words = it.text.replace(/\*/g, '').slice(0, 1200);
    if (!actsTags()) return plain(words);
    if (/\[[^\]\n]{1,40}\]/.test(words)) return words;
    if (it.spoken && bare(it.spoken) === bare(words)) return it.spoken;
    try {
        const { llm } = await import('./llm.js');
        const out = String(await llm(`This is a voice message said by ${who}. Add emotion tags in square brackets, in English, such as [laughs], [whispers], [sighs], [excited], [sad], [annoyed], [nervous], [softly], before the phrases they colour, fitting how ${who} feels. Do not change, add or remove any word. Answer with the tagged message only.\n\n${words}`, { raw: true, maxTokens: 2000 })).trim();
        if (bare(out) !== bare(words)) return words;
        it.spoken = out;
        saveState();
        return out;
    } catch (e) {
        console.warn('[Phone] could not add emotions', e);
        return words;
    }
}

// ---------------------------------------------------------------- playing

let ac = null;
let playing = null; // { id, nodes, voiceGain, ambience: [{ gain, key, volume }] }
let loading = null;
// Said on screen, not only in a toast that can end up hidden behind the phone.
const soundProblems = new Map();
const playedWith = new Map();
let testResult = '';

const level = percent => Math.max(0, Number(percent) || 0) / 100;

/** The model didn't name any noise: pick some from what they are doing now. */
async function chooseSounds(it, who) {
    const d = new Date();
    const now = d.getHours() * 60 + d.getMinutes();
    const block = (state().schedules?.[norm(who)] ?? []).find(b => (b.from <= b.to ? now >= b.from && now < b.to : now >= b.from || now < b.to));
    const known = soundNames(who);
    // Loaded here: a top-level import would loop back to the apps that import this file.
    const { llm } = await import('./llm.js');
    let out = '';
    try {
        out = await llm(`${who} records a voice message${block ? ` while: ${block.activity}` : ''}. They say: "${it.text.slice(0, 500)}"\nName 1 or 2 background noises heard behind their voice, in short plain English, separated by commas.${known.length ? ` Reuse these names when they fit: ${known.join(', ')}.` : ''} Answer with the names only.`, { raw: true, maxTokens: 2000 });
    } catch (e) {
        console.warn('[Phone] could not choose a background sound', e);
    }
    it.sounds = soundList(String(out).split('\n').filter(Boolean).pop()?.replace(/[.*]/g, '')).slice(0, 2).join(', ') || 'quiet room ambience';
    saveState();
}

/** Must run inside the tap, before any waiting, or the phone stays silent. */
function wake() {
    ac ??= new (window.AudioContext || window.webkitAudioContext)();
    ac.resume();
}

function stop() {
    if (!playing) return;
    const was = playing;
    playing = null;
    was.nodes.forEach(n => {
        try {
            n.stop();
        } catch { /* already over */ }
    });
    changed();
}

async function node(blob, volume, loop) {
    const source = ac.createBufferSource();
    source.buffer = await ac.decodeAudioData(await blob.arrayBuffer());
    source.loop = loop;
    const gain = ac.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(ac.destination);
    return { source, gain };
}

async function start(id, voiceBlob, sounds) {
    stop();
    const s = settings();
    const voice = voiceBlob ? await node(voiceBlob, level(s.voiceVolume), false) : null;
    const ambience = [];
    for (const x of sounds) {
        const n = await node(x.blob, level(s.ambienceVolume) * level(x.volume), true);
        ambience.push({ ...n, key: x.key, volume: x.volume });
    }
    const run = { id, voiceGain: voice?.gain, ambience, nodes: [voice, ...ambience].filter(Boolean).map(n => n.source) };
    playing = run;
    run.nodes.forEach(n => n.start());
    const end = () => {
        if (playing === run) stop();
    };
    if (voice) voice.source.onended = () => setTimeout(end, ambience.length ? 700 : 0);
    else setTimeout(end, 5000);
    changed();
}

const itemById = id => liveItems().find(x => String(x.id) === String(id));
const speakerOf = it => (it.dir === 'out' ? userName() : (it.group ? it.from : it.contact));
const voiceKey = name => (norm(name) === norm(userName()) ? `me:${persona().avatarId}` : norm(name));
const voiceFor = name => settings().voices?.[voiceKey(name)] ?? '';

async function play(id) {
    wake();
    if (playing?.id === id) return stop();
    if (loading) return toastr.info('One voice message at a time, this one is still being made.', 'Phone');
    const it = itemById(id);
    if (!it) return;
    const who = speakerOf(it);
    if (!voiceFor(who)) {
        toastr.info(`Choose a voice for ${who} first.`, 'Phone');
        return navigate('settings');
    }
    loading = id;
    changed();
    try {
        const text = await spokenText(it, who);
        const voice = await speech(voiceFor(who), text);
        const sounds = [];
        // None named, and not removed by hand: choose them now.
        if (it.dir === 'in' && !soundList(it.sounds).length && !it.noSounds) await chooseSounds(it, who);
        const problems = [];
        for (const name of soundList(it.sounds)) {
            try {
                // The very same sound as last time, if it is still in the library.
                const kept = library?.find(x => x.key === it.soundKeys?.[name]);
                sounds.push(kept ?? await sound(name, who));
            } catch (e) {
                problems.push(`${name}: ${e?.message ?? e}`);
                diag('Background sound', `"${name}" failed: ${e?.message ?? e}`);
            }
        }
        soundProblems.set(String(it.id), problems.join(' · '));
        it.soundKeys = Object.fromEntries(sounds.map(x => [x.name, x.key]));
        saveState();
        playedWith.set(String(it.id), sounds.map(x => x.name).join(', ') || 'no background sound');
        await start(id, voice, sounds);
    } finally {
        loading = null;
        changed();
    }
}

// ---------------------------------------------------------------- views

export function voiceBubble(it, textHtml) {
    const bars = Array.from({ length: 22 }, (_, k) => `<i style="height:${5 + ((k * 7 + it.text.length) % 15)}px"></i>`).join('');
    const secs = Math.max(2, Math.round(it.text.split(/\s+/).length / 2.5));
    const icon = loading === String(it.id) ? 'fa-spinner fa-spin' : playing?.id === String(it.id) ? 'fa-stop' : 'fa-play';
    const sounds = soundList(it.sounds);
    return `<div class="stp-bubble stp-voice" data-act="voice-play" data-id="${esc(it.id)}"><span class="stp-voice-play"><i class="fa-solid ${icon}"></i></span><span class="stp-voice-wave">${bars}</span><span class="stp-voice-time">0:${String(secs).padStart(2, '0')}</span></div>
        <div class="stp-voice-text">“${textHtml}”</div>
        <div class="stp-chips">${sounds.map(n => `<button class="stp-chip" data-act="voice-sound-remove" data-id="${esc(it.id)}" data-name="${esc(n)}" title="Remove this sound">🔊 ${esc(n)} ✕</button>`).join('')}${sounds.length < MAX_SOUNDS ? `<button class="stp-chip" data-act="voice-sound-add" data-id="${esc(it.id)}">+ sound</button>` : ''}</div>
        ${playedWith.has(String(it.id)) ? `<div class="stp-voice-text">Played with: ${esc(playedWith.get(String(it.id)))}</div>` : ''}
        ${soundProblems.get(String(it.id)) ? `<div class="stp-voice-text">⚠️ Background sound failed. ${esc(soundProblems.get(String(it.id)))}</div>` : ''}`;
}

let voiceList = null;

const slider = (label, value, attrs) => `<label class="stp-muted stp-small">${label}: <b>${value}%</b>
    <input type="range" min="0" max="200" step="5" value="${value}" ${attrs} style="width:100%"></label>`;

export function voiceSettingsCard() {
    const s = settings();
    if (!library) reloadLibrary().then(changed).catch(() => {});
    if (!voiceList && s.elevenKey) loadVoices().catch(() => {});
    const names = [userName(), ...people().filter(n => norm(n) !== norm(userName()))];
    const options = current => `<option value="">No voice</option>${(voiceList ?? []).map(v => `<option value="${esc(v.voice_id)}" ${v.voice_id === current ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}${current && !(voiceList ?? []).some(v => v.voice_id === current) ? `<option value="${esc(current)}" selected>Saved voice</option>` : ''}`;
    return `<div class="stp-card stp-form">
        <label>ElevenLabs key (stays in your SillyTavern)</label>
        <input type="password" class="stp-input" data-voice-set="elevenKey" value="${esc(s.elevenKey)}" autocomplete="off">
        <button class="stp-btn stp-btn-soft stp-btn-sm" data-act="voice-load">Load my voices</button>
        <label>Voice quality</label>
        <select class="stp-input" data-voice-set="voiceModel">${MODELS.map(([id, label]) => `<option value="${id}" ${s.voiceModel === id ? 'selected' : ''}>${label}</option>`).join('')}</select>
        ${slider('Voice volume', s.voiceVolume, 'data-voice-set="voiceVolume"')}
        ${slider('Ambient sounds volume', s.ambienceVolume, 'data-voice-set="ambienceVolume"')}
        <label>Who speaks with which voice</label>
        ${names.map(n => `<div class="stp-row-2"><span>${esc(n)}</span><select class="stp-input" data-voice-who="${esc(voiceKey(n))}">${options(voiceFor(n))}</select></div>`).join('')}
        <button class="stp-btn stp-btn-soft stp-btn-sm" data-act="voice-check">Test background sounds (rain)</button>
        ${testResult ? `<div class="stp-small">${esc(testResult)}</div>` : ''}
        <label>My sounds</label>
        ${(library ?? []).map(x => `<div>
            <div class="stp-row-title">${esc(x.name)} <span class="stp-muted stp-small">${x.owner ? `only ${esc(x.owner)}` : 'shared with everyone'}</span></div>
            ${slider('Volume', x.volume, `data-voice-sound="${esc(x.key)}"`)}
            <div class="stp-chips">
                <button class="stp-chip" data-act="voice-test" data-key="${esc(x.key)}">▶ Listen (free)</button>
                <button class="stp-chip" data-act="voice-redo" data-key="${esc(x.key)}">Make again (costs credits)</button>
                ${x.owner ? `<button class="stp-chip" data-act="voice-share" data-key="${esc(x.key)}">Share with everyone</button>` : ''}
                <button class="stp-chip" data-act="voice-delete" data-key="${esc(x.key)}">Delete</button>
            </div></div>`).join('') || '<div class="stp-muted stp-small">Sounds appear here after you play a voice message that has some.</div>'}
    </div>`;
}

async function loadVoices() {
    const data = await (await call('/voices')).json();
    voiceList = data.voices ?? [];
    changed();
}

// Sliders and lists save as they move, without redrawing the screen under the finger.
globalThis.document?.addEventListener?.('input', e => {
    const el = e.target;
    const d = el?.dataset;
    if (!d || !('voiceSet' in d || 'voiceWho' in d || 'voiceSound' in d)) return;
    const s = settings();
    if ('voiceSet' in d) {
        s[d.voiceSet] = el.type === 'range' ? Number(el.value) : el.value.trim();
        if (d.voiceSet === 'elevenKey') voiceList = null;
    } else if ('voiceWho' in d) {
        (s.voices ??= {})[d.voiceWho] = el.value;
    } else {
        const record = library?.find(x => x.key === d.voiceSound);
        if (!record) return;
        record.volume = Number(el.value);
        idb('sounds', 'readwrite', st => st.put(record)).catch(() => {});
    }
    if (el.type === 'range') el.parentElement.querySelector('b').textContent = `${el.value}%`;
    if (playing?.voiceGain) playing.voiceGain.gain.value = level(s.voiceVolume);
    playing?.ambience.forEach(a => {
        const volume = library?.find(x => x.key === a.key)?.volume ?? a.volume;
        a.gain.gain.value = level(s.ambienceVolume) * level(volume);
    });
    saveSettings();
});

function editSounds(id, change) {
    const it = itemById(id);
    if (!it) return;
    it.sounds = change(soundList(it.sounds)).join(', ');
    saveState();
    changed();
}

const safely = fn => async el => {
    try {
        await fn(el);
    } catch (e) {
        diag('Voice', e);
        toastr.error(String(e?.message ?? e), 'Phone');
    }
};

const record = key => library?.find(x => x.key === key);

export const voiceActions = {
    'voice-play': safely(el => play(el.dataset.id)),
    'voice-load': safely(async () => {
        await loadVoices();
        toastr.success(`${voiceList.length} voices found.`, 'Phone');
    }),
    'voice-sound-remove': el => {
        const it = itemById(el.dataset.id);
        if (it && soundList(it.sounds).length === 1) it.noSounds = true;
        editSounds(el.dataset.id, list => list.filter(n => n !== el.dataset.name));
    },
    'voice-check': async () => {
        wake();
        testResult = 'Testing…';
        changed();
        try {
            const x = await sound('rain', '');
            await start(`test:${x.key}`, null, [x]);
            testResult = '✅ It works: you should hear rain now.';
        } catch (e) {
            testResult = `❌ ${e?.message ?? e}`;
            diag('Sound test', e);
        }
        changed();
    },
    'voice-sound-add': safely(async el => {
        const c = SillyTavern.getContext();
        const value = await c.callGenericPopup('Which background sound? (in English, e.g. rain, dog barking)', c.POPUP_TYPE.INPUT, '');
        if (!value) return;
        const it = itemById(el.dataset.id);
        if (it) delete it.noSounds;
        editSounds(el.dataset.id, list => soundList([...list, value].join(',')));
    }),
    'voice-test': safely(async el => {
        wake();
        const x = record(el.dataset.key);
        if (x) await start(`test:${x.key}`, null, [x]);
    }),
    'voice-redo': safely(async el => {
        const x = record(el.dataset.key);
        if (!x || loading) return;
        loading = x.key;
        try {
            await makeSound(x.name, x.owner, x.volume);
            toastr.success(`"${x.name}" made again.`, 'Phone');
        } finally {
            loading = null;
            changed();
        }
    }),
    'voice-share': safely(async el => {
        const x = record(el.dataset.key);
        if (!x) return;
        await idb('sounds', 'readwrite', s => s.put({ ...x, key: `|${x.name}`, owner: '' }));
        await idb('sounds', 'readwrite', s => s.delete(x.key));
        await reloadLibrary();
        changed();
    }),
    'voice-delete': safely(async el => {
        stop();
        await idb('sounds', 'readwrite', s => s.delete(el.dataset.key));
        await reloadLibrary();
        changed();
    }),
};
