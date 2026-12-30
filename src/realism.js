// Making contacts behave like people: short replies, a daily routine that decides
// how fast they answer, and (in free mode) a card stripped of its original world.
import { soundNames } from './voice.js';
import { ctx, freeSession, saveSettings, saveState, settings, state } from './core.js';
import { fullCard } from './context.js';
import { llm } from './llm.js';
import { hashString, norm, parseJson, sameName } from './util.js';

const STATUSES = ['online', 'idle', 'busy', 'offline'];
export const STATUS_LABEL = { online: '🟢 online', idle: '🟡 away', busy: '🔴 busy', offline: '⚫ offline' };

const cardKey = (name, card) => `v2:${norm(name)}:${hashString(card)}`;

/** Free mode: reduce a card to the person alone, once, and remember it. */
export async function prepareFreeCard(name) {
    if (!freeSession()) return;
    const card = fullCard(name);
    if (!card) return;
    const cache = settings().freeCards ??= {};
    const key = cardKey(name, card);
    if (cache[key]) return;
    const out = await llm(`Below is a character card. Rewrite it keeping ONLY the person: name, age, gender, physical appearance, personality and way of speaking. Remove everything about their world, setting, era, place, job or role in that world, powers, history, relationships and scenario. Do not invent anything. Keep every physical detail. Answer with the rewritten description only, and finish it.\n\n${fullCard(name, 24000)}`, { raw: true, maxTokens: 6000 });
    cache[key] = String(out).trim();
    saveSettings();
}

export function setFreeCardText(name, text) {
    const card = fullCard(name);
    if (!card) return;
    (settings().freeCards ??= {})[cardKey(name, card)] = String(text).trim();
    saveSettings();
}

export function freeCardText(name, card) {
    return settings().freeCards?.[cardKey(name, card)] ?? '';
}

const minutes = t => {
    const m = /^(\d{1,2})[:h](\d{2})?/.exec(String(t ?? '').trim());
    return m ? (Number(m[1]) % 24) * 60 + Number(m[2] ?? 0) : null;
};

/** The routine block covering `date`, with when it ends. */
export function currentBlock(name, date = new Date()) {
    const blocks = state().schedules?.[norm(name)] ?? [];
    const now = date.getHours() * 60 + date.getMinutes();
    for (const b of blocks) {
        const inside = b.from <= b.to ? now >= b.from && now < b.to : now >= b.from || now < b.to;
        if (inside) return { ...b, endsIn: (b.to - now + 1440) % 1440 };
    }
    return null;
}

const writingStyle = new Map();

/** Creates a contact's daily routine and texting style, on the first message to them. */
export function ensureSchedule(name) {
    // Asked twice at once (message sent + reply being prepared): only one request.
    const key = `${freeSession()?.id ?? ctx().getCurrentChatId?.()}:${norm(name)}`;
    if (!writingStyle.has(key)) writingStyle.set(key, createSchedule(name).finally(() => writingStyle.delete(key)));
    return writingStyle.get(key);
}

async function createSchedule(name) {
    const st = state();
    st.schedules ??= {};
    st.styles ??= {};
    const key = norm(name);
    if (st.schedules[key] && st.styles[key]) return;
    await prepareFreeCard(name);
    const card = freeSession() ? freeCardText(name, fullCard(name) ?? '') : fullCard(name);
    const ask = () => llm(`[OOC: For ${name}, write (1) how they text and (2) their usual daily routine, fitting who they are and the current world.${card ? `\n${card}` : ''}
"style" must come from their personality, and covers: slang or formal, spelling mistakes, punctuation and capitals, abbreviations, emojis, whether they send photos or voice messages, short or long messages, one at a time or several in a row, how fast they engage. End it with 3 short example texts written exactly that way, in the language {{user}} writes in.
The routine covers the whole 24 hours, sleep included. Sleeping is offline.
Answer with JSON only: {"style":"a few sentences","blocks":[{"from":"07:00","to":"08:00","activity":"short description","status":"online, idle, busy or offline"}]}]`, { maxTokens: 6000 });
    // Models that think first can run out of room: one more try before giving up.
    let data = parseJson(await ask());
    if (!String(data?.style ?? '').trim()) data = parseJson(await ask());
    if (!String(data?.style ?? '').trim()) globalThis.toastr?.warning(`Couldn't write how ${name} texts. Open the card icon in the conversation and press "Create again".`, 'Phone');
    const style = String(data?.style ?? '').trim();
    const blocks = (data?.blocks ?? []).map(b => ({
        from: minutes(b.from), to: minutes(b.to), activity: String(b.activity ?? '').slice(0, 80),
        status: STATUSES.includes(norm(b.status)) ? norm(b.status) : 'online',
    })).filter(b => b.from !== null && b.to !== null);
    // Anything already there (maybe edited by the user) is kept.
    if (blocks.length) st.schedules[key] ??= blocks;
    if (style) st.styles[key] ??= style;
    saveState();
}

/** How long before they pick up their phone, in milliseconds. */
export function replyDelay(block, random = Math.random) {
    const between = (a, b) => Math.round((a + random() * (b - a)) * 1000);
    if (!block) return between(3, 10);
    if (block.status === 'offline') return block.endsIn * 60000 + between(60, 600);
    if (block.status === 'busy') return Math.min(block.endsIn * 60000, between(180, 600));
    if (block.status === 'idle') return between(40, 180);
    return between(3, 20);
}

/** Descriptions of the photos this character already has, newest first. */
function galleryOf(name) {
    const st = state();
    const camera = Object.entries(st.devices ?? {}).find(([n]) => sameName(n, name))?.[1].photos ?? [];
    const sent = (st.items ?? []).filter(x => x.image && x.imageUrl && sameName(x.from, name));
    const all = [...sent, ...camera.filter(p => p.album !== 'Hidden' && p.image)].sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
    return [...new Set(all.map(x => String(x.image).replace(/"/g, "'").slice(0, 120)))].slice(0, 12);
}

export function realismNote(name) {
    const b = currentBlock(name);
    const style = state().styles?.[norm(name)];
    const known = soundNames(name);
    const roll = galleryOf(name);
    const time = new Date().toTimeString().slice(0, 5);
    return `[Realism, overrides anything above: it is ${time}.${b ? ` ${name} is currently: ${b.activity}.` : ''}${style ? `\nHow ${name} texts. Write exactly like this from the very first message (spelling, punctuation, length, slang), this matters more than the card's way of narrating: ${style}` : ''}
Reply like a real person on their phone, not like a story: no narration, no speeches. How many messages, how long and in what tone depend on this style, on what they are doing right now and on what was sent. Put each separate message on its own line. To send a photo: <sms from="${name}" image="what it shows">optional caption</sms>. A photo is taken right now where you are, so the description says the place and what you are wearing there; if you send one you already have instead, add saved="true" and say so in the caption.${roll.length ? ` Already in your gallery (to send one, copy its description exactly into image): ${roll.map(d => `"${d}"`).join('; ')}.` : ''} A voice message (French: "vocal") is NOT a phone call: when asked for one, never use <call>, send <sms from="${name}" voice="true">the words they say</sms>. Say it with feeling: put emotion tags in square brackets, in English, inside the words ([laughs], [whispers], [sighs], [excited], [sad], [annoyed], [nervous], [softly]), and use hesitations and punctuation the way a real voice would. Always add sounds="..." to it: 1 to 3 short English names of what is heard behind your voice where you are right now (e.g. classroom chatter, rain, dog barking).${known.length ? ` Reuse these names when they fit: ${known.join(', ')}.` : ''}]`;
}

export function realisticOn() {
    return settings().realistic !== false && !!ctx();
}
