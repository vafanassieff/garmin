import { SCOPE } from './oauth.ts'

// The OAuth server's HTTP answers (see routes/oauth/, routes/[.]well-known.$.ts)

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

// RFC 9728: the MCP, and who issues its tokens
export const resourceMetadata = (origin: string) => ({
  resource: `${origin}/mcp`,
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'Garmin',
})

// RFC 8414: how to register, authorize and get tokens
export const serverMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  scopes_supported: [SCOPE],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
})

// A registration's JSON, 16 KiB at most, unread past that. As application/json only: a web page
// cannot send that from another site without a preflight, which fails (no CORS).
const MAX_JSON = 16_384
export const readJson = async (request: Request): Promise<unknown> => {
  const type = request.headers.get('content-type') ?? ''
  if (!/^application\/json\s*(?:;|$)/iu.test(type)) return undefined
  const length = Number(request.headers.get('content-length'))
  if (!Number.isInteger(length) || length <= 0 || length > MAX_JSON) return undefined
  try {
    return (await request.json()) as unknown
  } catch {
    return undefined
  }
}

export const escapeHtml = (value: string) =>
  value.replaceAll(
    /[&<>"']/gu,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
      character
  )

// The OAuth pages: plain HTML from the server, styled like the app (ink on paper, the same token
// values as styles.css's, which src/styles.test.ts checks, and its two typefaces from /fonts).
// Every value in them goes through escapeHtml.
const STYLE = `
@font-face{font-family:'Newsreader';font-weight:200 800;font-display:swap;src:url('/fonts/newsreader.woff2') format('woff2')}
@font-face{font-family:'Archivo';font-weight:100 900;font-display:swap;src:url('/fonts/archivo.woff2') format('woff2')}
:root{color-scheme:light;--page:#f5f5f3;--surface:#ffffff;--ink:#0a0a0a;--ink-2:#3a3a3a;--line:#c9c9c5;--axis:#8a8a86;--ring:#0a0a0a;--accent:#0a0a0a;--accent-ink:#f5f5f3;--critical:#b5370b;--serif:'Newsreader',Georgia,serif;font-family:'Archivo',system-ui,-apple-system,'Segoe UI',sans-serif}
body{margin:0;background:var(--page);color:var(--ink);-webkit-font-smoothing:antialiased}
.shell{max-width:460px;margin:0 auto;padding:14vh 20px 32px}
.card{border-top:1px solid var(--ink);padding:18px 0 0}
h1{font-family:var(--serif);font-weight:400;font-size:36px;line-height:1.05;letter-spacing:-.025em;text-transform:lowercase;margin:0 0 12px}
p{color:var(--ink-2);font-size:14px;line-height:1.55;margin:8px 0}
strong{color:var(--ink);font-weight:600}
ul{color:var(--ink-2);font-size:14px;line-height:1.55;padding-left:18px;margin:8px 0}
code{font-size:13px}
.actions{display:flex;gap:8px;margin-top:20px}
button{font:inherit;font-size:13.5px;font-weight:500;padding:11px 16px;border-radius:0;cursor:pointer;border:0}
.primary{background:var(--accent);color:var(--accent-ink)}
.secondary{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ring)}
.error{color:var(--critical)}
a{color:var(--ink);text-underline-offset:3px}`

export const page = (
  title: string,
  body: string,
  { status = 200, head = '' }: { readonly status?: number; readonly head?: string } = {}
) =>
  new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">${head}<title>Garmin · ${escapeHtml(title)}</title><style>${STYLE}</style></head><body><div class="shell"><div class="card">${body}</div></div></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } }
  )

// Back to the client (its loopback redirect, out of this site): a page that goes there, as a
// redirect answering the consent form would be stopped by the CSP's form-action 'self'. Denied,
// only a local app is gone back to at once: a web address gets a link to follow, or not.
export const backTo = (location: string, allowed: boolean) => {
  const href = escapeHtml(location)
  const title = allowed ? 'Accès autorisé' : 'Accès refusé'
  const at_once = allowed || new URL(location).protocol === 'http:'
  return page(
    title,
    at_once
      ? `<h1>${title}</h1><p>Retour vers l'application… <a href="${href}">Continuer</a></p>`
      : `<h1>${title}</h1><p>L'application n'a reçu aucun accès. <a href="${href}">Le lui dire</a> · <a href="/">Retour à l'app</a></p>`,
    at_once ? { head: `<meta http-equiv="refresh" content="0;url=${href}">` } : {}
  )
}
