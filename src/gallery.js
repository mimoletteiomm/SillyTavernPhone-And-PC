// Reads the pictures kept by the Opus Pro image extension. Both extensions run on
// the same page, so its browser database is readable. Read only: nothing is changed.
import { changed, ctx } from './core.js';

const DB = 'opus_pro_v4_gallery';
const STORE = 'messages';
const BACKGROUNDS = '__backgrounds__';

let cache = null;
let loading = false;

function open() {
    return new Promise(resolve => {
        const req = indexedDB.open(DB);
        // It didn't exist: don't create it in the other extension's place.
        req.onupgradeneeded = () => req.transaction.abort();
        req.onsuccess = () => resolve(req.result);
        req.onerror = e => {
            e.preventDefault?.();
            resolve(null);
        };
    });
}

/** Flattens the stored records into pictures, newest first. */
export function flatten(rows) {
    return rows.flatMap(rec => (rec?.items ?? []).filter(x => x?.dataUrl).map((x, i) => ({
        id: `${rec.key}#${x.id ?? i}`,
        url: x.dataUrl,
        chatId: rec.chatId,
        background: rec.chatId === BACKGROUNDS,
        time: Number(x.meta?.timestamp) || Number(/\d{13}/.exec(String(x.id))?.[0]) || 0,
    }))).sort((a, b) => b.time - a.time);
}

async function read() {
    const db = await open();
    if (!db) return [];
    try {
        if (!db.objectStoreNames.contains(STORE)) return [];
        return await new Promise(resolve => {
            const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
            req.onsuccess = () => resolve(flatten(req.result ?? []));
            req.onerror = () => resolve([]);
        });
    } finally {
        db.close();
    }
}

/** The pictures (null while loading). */
export function galleryImages() {
    if (!cache && !loading) reloadGallery();
    return cache;
}

export async function reloadGallery() {
    if (loading) return;
    loading = true;
    try {
        cache = await read();
    } catch (e) {
        console.warn('[Phone] could not read the image gallery', e);
        cache = [];
    }
    loading = false;
    changed();
}

export const currentChatImages = list => list.filter(x => x.chatId === String(ctx().getCurrentChatId?.() ?? ''));
