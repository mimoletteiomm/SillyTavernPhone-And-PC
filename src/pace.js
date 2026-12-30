// Several texts in one reply arrive one by one, with "typing…" in between.
// The items are all saved at once; the later ones just stay out of sight until
// their time, so nothing is lost if the page is closed.

/** How long it takes them to type this one, in milliseconds. */
export function typingTime(it) {
    return Math.min(20000, 4000 + String(it.text ?? '').length * 120);
}

export const isTyping = (it, now = Date.now()) => it.showAt > now;

/** Spaces out incoming texts. Returns the ones that are held back. */
export function paceItems(items, now = Date.now()) {
    const incoming = items.filter(x => x.kind === 'sms' && x.dir === 'in');
    let at = now;
    return incoming.slice(1).map(it => {
        at += typingTime(it);
        it.showAt = at;
        it.time = at;
        return it;
    });
}
