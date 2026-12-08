export const CONSENT_KEY = "tunetapper_cookie_consent"

/**
 * Inline script for <head>: marks <html data-consent> before first paint when a
 * choice is already stored, so the server-rendered cookie banner is hidden by
 * CSS (see globals.css) without a flash.
 */
export const CONSENT_BOOT_SCRIPT = `try{var c=localStorage.getItem("${CONSENT_KEY}");if(c==="accepted"||c==="declined")document.documentElement.dataset.consent=c}catch(e){}`
