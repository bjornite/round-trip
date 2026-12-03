/**
 * Turn a server event line into the toast a phone or the projector should show.
 * Personal lines ("You got Jitter from Alice!") win over the room-wide feed.
 */

export function presentToast(text, myName) {
  const plain = { text: text || "", big: false, follow: null, personal: false };
  if (!text) return plain;
  const bandwidth = text.includes("+1000 Mbps") || text.includes("took Bandwidth");
  if (bandwidth && (!myName || text.startsWith(`${myName} `))) {
    return {
      text: "+1000 Mbps!",
      big: true,
      follow: "Bandwidth doesn't fix latency",
      personal: true,
    };
  }
  if (!myName) return plain;
  const landed = " landed ";
  const onMe = ` on ${myName}`;
  if (text.includes(landed) && text.endsWith(onMe)) {
    const src = text.slice(0, text.indexOf(landed));
    const effect = text.slice(text.indexOf(landed) + landed.length, text.length - onMe.length);
    if (src && effect) {
      return { text: `You got ${effect} from ${src}!`, big: false, follow: null, personal: true };
    }
  }
  const hitBy = `${myName} is hit by `;
  if (text.startsWith(hitBy)) {
    return { text: `You got ${text.slice(hitBy.length)}!`, big: false, follow: null, personal: true };
  }
  const took = `${myName} took `;
  if (text.startsWith(took)) {
    return { text: `You got ${text.slice(took.length)}!`, big: false, follow: null, personal: true };
  }
  if (text.startsWith(`${myName} flooded`)) {
    return { text: "You flooded the arena", big: false, follow: null, personal: true };
  }
  return plain;
}

export function pickToast(events, myName) {
  const list = Array.isArray(events) ? events.filter((item) => typeof item === "string" && item) : [];
  if (myName) {
    for (let i = list.length - 1; i >= 0; i--) {
      const toast = presentToast(list[i], myName);
      if (toast.personal) return toast;
    }
  }
  if (!list.length) return null;
  return presentToast(list[list.length - 1], null);
}
