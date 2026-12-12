// Welcher Browser auf welchem System? Nur für die Installationsanleitung (js/install.js).
// Hintergrund: Zum Home-Bildschirm übernehmen Name und App-Symbol zuverlässig nur Safari und
// Chrome (iPhone) bzw. Browser mit Installationsdialog (Android). Andere Browser geben teils nur
// Adresse und Seitentitel weiter – dann entsteht ein Buchstaben-Symbol (z. B. Ecosia auf dem iPhone).

// Apps mit eingebautem Browserfenster: dort lässt sich nichts zum Home-Bildschirm hinzufügen
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|Twitter|LinkedInApp|Pinterest|MicroMessenger|TikTok|musical_ly|BytedanceWebview|WhatsApp|Threads|Barcelona/;
// iPhone: eigene Browser auf Safari-Technik (Chrome hat „CriOS“, läuft über den Teilen-Dialog sauber)
const IOS_OTHER = /FxiOS|EdgiOS|OPiOS|OPT\/|Ddg\/|DuckDuckGo|GSA\/|YaBrowser|Ecosia|Brave|Focus|Vivaldi/;
// Android: Browser außer Chrome (mit oder ohne Installationsdialog)
const ANDROID_OTHER = /Firefox\/|SamsungBrowser|EdgA|OPR\/|OPX|YaBrowser|Ecosia|DuckDuckGo|Vivaldi|UCBrowser|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|Brave/;

/**
 * @returns {{os: 'ios'|'android'|'other', browser: 'safari'|'chrome'|'other'|'inapp'}}
 * iPad meldet sich als Mac – erkennbar an Touch (`maxTouchPoints`).
 */
export function detectBrowser(ua = '', { platform = '', touchPoints = 0 } = {}) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
  if (ios) {
    if (IN_APP.test(ua) || !/Safari\//.test(ua)) return { os: 'ios', browser: 'inapp' };
    if (/CriOS\//.test(ua)) return { os: 'ios', browser: 'chrome' };
    if (/Version\/[\d.]+/.test(ua) && !IOS_OTHER.test(ua)) return { os: 'ios', browser: 'safari' };
    return { os: 'ios', browser: 'other' };
  }
  if (/Android/.test(ua)) {
    if (IN_APP.test(ua) || /; wv\)/.test(ua)) return { os: 'android', browser: 'inapp' };
    if (/Chrome\//.test(ua) && !ANDROID_OTHER.test(ua)) return { os: 'android', browser: 'chrome' };
    return { os: 'android', browser: 'other' };
  }
  return { os: 'other', browser: 'other' };
}

/**
 * Welche Anleitung? `native`: Installationsdialog des Browsers; `ios`: Teilen → Zum Home-Bildschirm
 * (Safari, Chrome); `ios-elsewhere`: Hinweis „in Safari öffnen“; `android`: Menü → Installieren,
 * mit Hinweis auf Chrome; `android-elsewhere`: Hinweis „im Browser öffnen“; `none`: kein Knopf.
 * Chrome auf Android ohne Dialog: schon installiert oder (noch) nicht installierbar → kein Knopf.
 */
export function installMode({ os, browser }, { prompt = false, standalone = false } = {}) {
  if (standalone) return 'none';
  if (prompt) return 'native';
  if (os === 'ios') return browser === 'safari' || browser === 'chrome' ? 'ios' : 'ios-elsewhere';
  if (os === 'android') return browser === 'chrome' ? 'none' : browser === 'inapp' ? 'android-elsewhere' : 'android';
  return 'none';
}

/** Adresse, die direkt Safari (iOS 17+) bzw. Chrome (Android) öffnet; ohne Chrome bleibt es beim Link. */
export function openInUrl(os, url) {
  if (os === 'ios') return 'x-safari-' + url;
  const u = new URL(url);
  return `intent://${u.host}${u.pathname}#Intent;scheme=${u.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
}
