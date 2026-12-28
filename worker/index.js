// TIPLA Website – Cloudflare Worker
// Liefert die statische Astro-Seite aus (über ASSETS) und nimmt das Demo-Formular unter /api/demo an.
// Die Anfrage wird per Resend als E-Mail an MAIL_TO geschickt.
//
// Geheimnisse (im Cloudflare-Dashboard als "Secret" anlegen, nie ins Repository):
//   RESEND_API_KEY     – Resend-Schlüssel nur für die Website, Recht "Sending access"
//   TURNSTILE_SECRET   – optional, geheimer Schlüssel für Cloudflare Turnstile
//   SITE_PASSWORT      – optional: solange gesetzt, ist die ganze Seite per Passwort geschützt
//                        (Benutzername "tipla"). Zum Start der Seite einfach löschen.
// Variablen (wrangler.jsonc): MAIL_TO, MAIL_FROM

const MAX_LAENGE = 200;
const TAETIGKEIT = {
  beratung: 'Beratung im Handwerk',
  steuer: 'Steuerberatung',
  aussendienst: 'Außendienst oder Handel',
  software: 'CAD, Software oder Maschinen',
  anderes: 'etwas anderes',
};
const MITARBEITER = new Set(['1-5', '6-15', '16-30', '30+']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // www.tipla.app → tipla.app
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }

    // Passwortschutz bis zum öffentlichen Start
    if (env.SITE_PASSWORT && !passwortOk(request, env.SITE_PASSWORT)) {
      return new Response('Diese Seite ist noch nicht öffentlich.', {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Basic realm="TIPLA", charset="UTF-8"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (url.pathname === '/api/demo') {
      if (request.method !== 'POST') {
        return new Response('Methode nicht erlaubt', { status: 405, headers: { Allow: 'POST' } });
      }
      return demoAnfrage(request, env, url);
    }

    if (url.pathname.startsWith('/videos/') && url.pathname.endsWith('.mp4')) {
      return videoAusliefern(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};

// Videos mit Teilabrufen (Range) ausliefern: iPhone und Safari spielen sonst nichts ab
export async function videoAusliefern(request, env) {
  const kopf = new Headers(request.headers);
  const bereich = kopf.get('Range');
  kopf.delete('Range');
  kopf.delete('If-Range');
  const antwort = await env.ASSETS.fetch(new Request(request.url, { method: request.method, headers: kopf }));
  if (antwort.status !== 200) return antwort;

  const neu = new Headers(antwort.headers);
  neu.set('Accept-Ranges', 'bytes');
  const treffer = /^bytes=(\d*)-(\d*)$/.exec(bereich ?? '');
  if (request.method !== 'GET' || !treffer || (!treffer[1] && !treffer[2])) {
    return new Response(antwort.body, { status: 200, headers: neu });
  }

  const daten = await antwort.arrayBuffer();
  const gesamt = daten.byteLength;
  // „bytes=-500“ meint die letzten 500 Bytes
  const von = treffer[1] ? Number(treffer[1]) : Math.max(0, gesamt - Number(treffer[2]));
  const bis = treffer[1] && treffer[2] ? Math.min(Number(treffer[2]), gesamt - 1) : gesamt - 1;
  if (von >= gesamt || von > bis) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${gesamt}` } });
  }
  neu.set('Content-Range', `bytes ${von}-${bis}/${gesamt}`);
  neu.set('Content-Length', String(bis - von + 1));
  return new Response(daten.slice(von, bis + 1), { status: 206, headers: neu });
}

async function demoAnfrage(request, env, url) {
  const weiter = (pfad) => Response.redirect(new URL(pfad, url.origin).toString(), 303);
  let partner = false; // Formular auf /partner
  const fehler = (grund) => {
    console.warn('Anfrage abgelehnt:', grund);
    return weiter('/anfrage-fehler?grund=' + grund + (partner ? '&von=partner' : ''));
  };

  let form;
  try {
    form = await request.formData();
  } catch {
    return fehler('format');
  }

  const feld = (name) => String(form.get(name) ?? '').trim().slice(0, MAX_LAENGE);

  partner = feld('anliegen') === 'partner';
  const danke = partner ? '/danke-partner' : '/danke';

  // Honigtopf: Bots füllen das versteckte Feld aus. Still "erfolgreich" antworten.
  if (feld('bot-field')) return weiter(danke);

  const daten = {
    name: feld('name'),
    betrieb: feld('betrieb'),
    email: feld('email'),
    telefon: feld('telefon'),
    mitarbeiter: MITARBEITER.has(feld('mitarbeiter')) ? feld('mitarbeiter') : 'keine Angabe',
    anliegen: partner ? 'Partner' : feld('anliegen') === 'pilot' ? 'Pilotbetrieb' : 'Demo',
    datenschutz: form.get('datenschutz') !== null,
  };

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(daten.email);
  // Partner dürfen ohne Firma anfragen (Selbstständige, Einzelunternehmer)
  if (!daten.name || (!daten.betrieb && !partner) || !emailOk || !daten.datenschutz) {
    return fehler('angaben');
  }

  // Spam-Schutz prüfen, sofern eingerichtet
  if (env.TURNSTILE_SECRET) {
    // Token NICHT auf MAX_LAENGE kürzen: Turnstile-Tokens sind deutlich länger als 200 Zeichen
    const token = String(form.get('cf-turnstile-response') ?? '').trim().slice(0, 4096);
    const ok = await turnstilePruefen(env.TURNSTILE_SECRET, token, request);
    if (!ok) return fehler('spamschutz');
  }

  if (!env.RESEND_API_KEY) {
    console.error('RESEND_API_KEY fehlt');
    return fehler('versand');
  }

  const partnerText = [
    'Neue Partner-Anfrage über tipla.app',
    '',
    `Name:      ${daten.name}`,
    `Firma:     ${daten.betrieb || '–'}`,
    `E-Mail:    ${daten.email}`,
    `Telefon:   ${daten.telefon || '–'}`,
    `Tätigkeit: ${Object.hasOwn(TAETIGKEIT, feld('taetigkeit')) ? TAETIGKEIT[feld('taetigkeit')] : 'keine Angabe'}`,
    '',
    'Woher kennst du Tischlereien?',
    String(form.get('nachricht') ?? '').trim().slice(0, 1500) || '–',
    '',
    `Eingang: ${new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}`,
    'Einwilligung Datenschutz: ja',
  ].join('\n');

  const text = partner ? partnerText : [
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
      subject: `${daten.anliegen}-Anfrage: ${daten.betrieb || daten.name}`,
      text,
    }),
  });

  if (!antwort.ok) {
    console.error('Resend-Fehler', antwort.status, await antwort.text());
    return fehler('versand');
  }

  return weiter(danke);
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
    if (ergebnis.success !== true) console.warn('Turnstile abgelehnt:', JSON.stringify(ergebnis['error-codes'] || []));
    return ergebnis.success === true;
  } catch {
    return false;
  }
}

function passwortOk(request, passwort) {
  const kopf = request.headers.get('Authorization') || '';
  if (!kopf.startsWith('Basic ')) return false;
  let klartext;
  try {
    klartext = atob(kopf.slice(6));
  } catch {
    return false;
  }
  const trenner = klartext.indexOf(':');
  const benutzer = klartext.slice(0, trenner);
  const eingabe = klartext.slice(trenner + 1);
  return benutzer === 'tipla' && gleich(eingabe, passwort);
}

// Vergleich ohne frühen Abbruch (gegen Zeitmessungs-Angriffe)
function gleich(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let unterschied = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) unterschied |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return unterschied === 0;
}
