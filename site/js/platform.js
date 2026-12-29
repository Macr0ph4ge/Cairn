// What kind of device this is, for the few places where iPhone needs its own route.

const agent = navigator.userAgent;
const isIPad = /iPad/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const DEVICE = /iPhone/.test(agent) ? 'iPhone' : isIPad ? 'iPad' : 'device';
export const isIOS = DEVICE !== 'device';

/** True when opened from its Home Screen icon rather than in a browser tab. */
export const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Asks the phone not to clear Cairn's records when it runs low on space. */
export async function protectStorage() {
  try {
    return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}
