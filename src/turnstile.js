// Öffentlicher Site-Key für Cloudflare Turnstile (darf im Repo stehen).
// Der geheime Schlüssel liegt nur als Secret TURNSTILE_SECRET im Worker.
// Eine Build-Variable PUBLIC_TURNSTILE_SITEKEY hat Vorrang; leer setzen = Turnstile aus.
const ausBuild = import.meta.env.PUBLIC_TURNSTILE_SITEKEY;
export const turnstileKey = ausBuild !== undefined ? ausBuild : '0x4AAAAAAGpnTmOKPC5y02ME';
