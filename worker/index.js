// TIPLA Website – Cloudflare Worker
// Liefert die statische Astro-Seite aus (über ASSETS) und nimmt das Demo-Formular unter /api/demo an.
// Die Anfrage wird per Resend als E-Mail an MAIL_TO geschickt.
//
// Geheimnisse (im Cloudflare-Dashboard als "Secret" anlegen, nie ins Repository):
//   RESEND_API_KEY     – Resend-Schlüssel nur für die Website, Recht "Sending access"
//   TURNSTILE_SECRET   – optional, geheimer Schlüssel für Cloudflare Turnstile
// Variablen (wrangler.jsonc): MAIL_TO, MAIL_FROM

const MAX_LAENGE = 200;
const MITARBEITER = new Set(['1-5', '6-20', '21-50', '50+']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/demo') {
      if (request.method !== 'POST') {
        return new Response('Methode nicht erlaubt', { status: 405, headers: { Allow: 'POST' } });
      }
      return demoAnfrage(request, env, url);
    }

    return env.ASSETS.fetch(request);
  },
};

async function demoAnfrage(request, env, url) {
  const weiter = (pfad) => Response.redirect(new URL(pfad, url.origin).toString(), 303);

  let form;
  try {
    form = await request.formData();
  } catch {
    return weiter('/anfrage-fehler');
  }

  const feld = (name) => String(form.get(name) ?? '').trim().slice(0, MAX_LAENGE);

  // Honigtopf: Bots füllen das versteckte Feld aus. Still "erfolgreich" antworten.
  if (feld('bot-field')) return weiter('/danke');

  const daten = {
    name: feld('name'),
    betrieb: feld('betrieb'),
    email: feld('email'),
    telefon: feld('telefon'),
    mitarbeiter: MITARBEITER.has(feld('mitarbeiter')) ? feld('mitarbeiter') : 'keine Angabe',
    anliegen: feld('anliegen') === 'pilot' ? 'Pilotbetrieb' : 'Demo',
    datenschutz: form.get('datenschutz') !== null,
  };

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(daten.email);
  if (!daten.name || !daten.betrieb || !emailOk || !daten.datenschutz) {
    return weiter('/anfrage-fehler');
  }

  // Spam-Schutz prüfen, sofern eingerichtet
  if (env.TURNSTILE_SECRET) {
    const ok = await turnstilePruefen(env.TURNSTILE_SECRET, feld('cf-turnstile-response'), request);
    if (!ok) return weiter('/anfrage-fehler');
  }

  if (!env.RESEND_API_KEY) {
    console.error('RESEND_API_KEY fehlt');
    return weiter('/anfrage-fehler');
  }

  const text = [
    `Neue Anfrage über tipla.app: ${daten.anliegen}`,
    '',
    `Anliegen:    ${daten.anliegen === 'Pilotbetrieb' ? 'Pilotbetrieb werden' : 'Demo ansehen'}`,
    `Name:        ${daten.name}`,
    `Betrieb:     ${daten.betrieb}`,
    `E-Mail:      ${daten.email}`,
    `Telefon:     ${daten.telefon || '–'}`,
    `Mitarbeiter: ${daten.mitarbeiter}`,
    '',
    `Eingang: ${new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}`,
    'Einwilligung Datenschutz: ja',
  ].join('\n');

  const antwort = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [env.MAIL_TO],
      reply_to: daten.email,
      subject: `${daten.anliegen === 'Pilotbetrieb' ? 'Pilotbetrieb' : 'Demo'}-Anfrage: ${daten.betrieb}`,
      text,
    }),
  });

  if (!antwort.ok) {
    console.error('Resend-Fehler', antwort.status, await antwort.text());
    return weiter('/anfrage-fehler');
  }

  return weiter('/danke');
}

async function turnstilePruefen(secret, token, request) {
  if (!token) return false;
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) body.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const ergebnis = await r.json();
    return ergebnis.success === true;
  } catch {
    return false;
  }
}
