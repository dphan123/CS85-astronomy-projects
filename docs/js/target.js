// The object you picked in the Find tab. The Sky tab shows an arrow to it until you clear it.
// A target is { kind: "star" | "deep" | "solar" | "constellation", i or name, label }.
let target = null;
const listeners = new Set();
export const getTarget = () => target;
export function setTarget(t) { target = t; for (const fn of listeners) fn(t); }
export function onTarget(fn) { listeners.add(fn); }
