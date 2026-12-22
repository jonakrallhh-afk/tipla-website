# tipla-website

Website für TIPLA unter https://tipla.app – gebaut mit [Astro](https://astro.build), gehostet auf Cloudflare Workers (statische Dateien + kleine Funktion für das Demo-Formular).

## Aufbau

- `src/pages/` – die einzelnen Seiten (`index.astro` = Startseite)
- `src/layouts/Base.astro` – gemeinsames Grundgerüst (Kopfbereich, Farben, Schrift)
- `public/` – statische Dateien wie das Favicon
- `src/videos.js` – Liste der Videos auf `/videos`; Dateien (mp4, webp, vtt) liegen in `public/videos/`
- `worker/index.js` – nimmt das Demo-Formular unter `/api/demo` an und schickt es per Resend an info@tipla.app
- `wrangler.jsonc` – Cloudflare-Einstellungen (Build-Ordner, Absender/Empfänger)

## Lokal starten

```bash
npm install
npm run dev
```

## Veröffentlichen

Jeder Push auf `main` wird von Cloudflare (Workers Builds) gebaut und live gestellt.

Geheimnisse nur im Cloudflare-Dashboard hinterlegen, nie im Repository (es ist öffentlich):

- `RESEND_API_KEY` – eigener Resend-Schlüssel der Website, nur Senderecht
- `TURNSTILE_SECRET` – optional, Spam-Schutz
- Turnstile-Site-Key steht in `src/turnstile.js` (öffentlich); Build-Variable `PUBLIC_TURNSTILE_SITEKEY` überschreibt ihn
Änderungen laufen über einen eigenen Branch und eine Vorschau, bevor sie auf `main` landen.
