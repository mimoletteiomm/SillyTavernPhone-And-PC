// Making contacts behave like people: short replies, a daily routine that decides
// how fast they answer, and (in free mode) a card stripped of its original world.
import { ctx, freeSession, saveSettings, saveState, settings, state } from './core.js';
import { fullCard } from './context.js';
import { llm } from './llm.js';
import { hashString, norm, parseJson } from './util.js';

const STATUSES = ['online', 'idle', 'busy', 'offline'];
export const STATUS_LABEL = { online: '🟢 online', idle: '🟡 away', busy: '🔴 busy', offline: '⚫ offline' };

/** Free mode: reduce a card to the person alone, once, and remember it. */
export async function prepareFreeCard(name) {
    if (!freeSession()) return;
    const card = fullCard(name);
    if (!card) return;
    const cache = settings().freeCards ??= {};
    const key = `${norm(name)}:${hashString(card)}`;
    if (cache[key]) return;
    const out = await llm(`Below is a character card. Rewrite it keeping ONLY the person: name, age, gender, physical appearance, personality and way of speaking. Remove everything about their world, setting, era, place, job or role in that world, powers, history, relationships and scenario. Do not invent anything. Answer with the rewritten description only.\n\n${card}`, { raw: true, maxTokens: 700 });
    cache[key] = String(out).trim();
    saveSettings();
}

export function freeCardText(name, card) {
    return settings().freeCards?.[`${norm(name)}:${hashString(card)}`] ?? '';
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

export async function ensureSchedule(name) {
    const st = state();
    st.schedules ??= {};
    if (st.schedules[norm(name)]) return;
    await prepareFreeCard(name);
    const card = freeSession() ? freeCardText(name, fullCard(name) ?? '') : fullCard(name);
    const raw = await llm(`[OOC: Write ${name}'s usual daily routine, fitting who they are and the current world.${card ? `\n${card}` : ''}\nCover the whole 24 hours, sleep included. Answer with JSON only: {"blocks":[{"from":"07:00","to":"08:00","activity":"short description","status":"online, idle, busy or offline"}]}. Sleeping is offline.]`, { maxTokens: 900 });
    const blocks = (parseJson(raw)?.blocks ?? []).map(b => ({
        from: minutes(b.from), to: minutes(b.to), activity: String(b.activity ?? '').slice(0, 80),
        status: STATUSES.includes(norm(b.status)) ? norm(b.status) : 'online',
    })).filter(b => b.from !== null && b.to !== null);
    if (!blocks.length) return; // try again next time
    st.schedules[norm(name)] = blocks;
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

export function realismNote(name) {
    const b = currentBlock(name);
    const time = new Date().toTimeString().slice(0, 5);
    return `[Realism, overrides anything above: it is ${time}.${b ? ` ${name} is currently: ${b.activity}.` : ''} Reply the way a real person texts: ONE short message, about as long as what you received. A "hi" gets a few words. A second message only if truly needed, never more. No speeches, no narration.]`;
}

/** At most two bubbles, however the model wrote them. */
export function trimReply(mes) {
    let count = 0;
    return String(mes).replace(/<(sms|text)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (_, tag, attrs, body) => {
        if (++count > 2) return '';
        return `<${tag}${attrs}>${body.trim().replace(/\s*\n+\s*/g, ' ')}</${tag}>`;
    }).replace(/(<\/(?:sms|text)>)\s*(?=<)/gi, '$1\n').trim();
}

export function realisticOn() {
    return settings().realistic !== false && !!ctx();
}
