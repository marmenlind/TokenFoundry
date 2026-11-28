import { base64url, EncryptJWT, jwtDecrypt } from 'jose';
import { isRecord } from '../lib/json.ts';
import { cookie, fail, readCookie, redirect } from './http.ts';

export interface AuthConfig {
  EDITOR_ORIGIN: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GIT_SESSION_KEY: string;
  GITHUB_APP_SLUG?: string;
}

export interface ResolvedSession {
  subject: string;
  legacySubject?: string;
  transport: 'cookie' | 'bearer';
  gitToken?: string;
  login?: string;
  setCookie?: string;
}

const stateCookie = '__Secure-token-git-state';
const sessionCookie = '__Secure-token-foundry-session';
const sessionAudience = 'token-foundry-session';
const stateAudience = 'token-foundry-oauth-state';
const stateAge = 600;
const sessionAge = 30 * 24 * 3600;
const gitTokenAge = 8 * 3600;
const oauthOrigin = 'https://github.com';
const subjectPattern = /^(?:anon|github):[\w-]+$/u;
const anonymousSubjectPattern = /^anon:[\w-]+$/u;
const nativeRedirectPattern = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}\/[\w./-]*$/u;
const callback = (origin: string) => origin + '/git/callback';
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)));

function encryptionKey(config: AuthConfig): Uint8Array {
  const encoded = config.GIT_SESSION_KEY;
  if (!/^[\w-]{43}$/u.test(encoded)) fail(503, 'The Foundry session service is unavailable.');
  const key = base64url.decode(encoded);
  if (key.byteLength !== 32) fail(503, 'The Foundry session service is unavailable.');
  return key;
}

async function seal(payload: Record<string, unknown>, audience: string, age: number, config: AuthConfig, subject?: string) {
  const jwt = new EncryptJWT(payload)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + age);
  if (subject) jwt.setSubject(subject);
  return jwt.encrypt(encryptionKey(config));
}

async function unseal(value: string | undefined, audience: string, config: AuthConfig) {
  if (!value) return undefined;
  const key = encryptionKey(config);
  try {
    const { payload } = await jwtDecrypt(value, key, {
      audience,
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
      requiredClaims: ['exp'],
    });
    return payload;
  } catch {
    return undefined;
  }
}

function sessionFromPayload(payload: Record<string, unknown>, transport: 'cookie' | 'bearer'): ResolvedSession | undefined {
  const subject = payload['sub'];
  if (typeof subject !== 'string' || !subjectPattern.test(subject)) return undefined;
  const legacy = typeof payload['anon'] === 'string' && anonymousSubjectPattern.test(payload['anon']) ? payload['anon'] : undefined;
  const now = Math.floor(Date.now() / 1000);
  const rawToken = payload['gitToken'];
  const rawExp = payload['gitExp'];
  const validGit = typeof rawToken === 'string' && /^ghu_\w+$/u.test(rawToken) &&
    typeof rawExp === 'number' && Number.isFinite(rawExp) && rawExp > now;
  const login = typeof payload['login'] === 'string' && payload['login'] ? payload['login'] : undefined;
  return {
    subject,
    ...(legacy && legacy !== subject ? { legacySubject: legacy } : {}),
    transport,
    ...(validGit ? { gitToken: rawToken, ...(login ? { login } : {}) } : {}),
  };
}

export async function createAnonymousSession(config: AuthConfig): Promise<{ token: string; subject: string; expiresAt: number; setCookie: string }> {
  const subject = 'anon:' + random();
  const expiresAt = Date.now() + sessionAge * 1000;
  const token = await seal({}, sessionAudience, sessionAge, config, subject);
  return { token, subject, expiresAt, setCookie: cookie(sessionCookie, token, sessionAge) };
}

export async function resolveSession(
  request: Request,
  config: AuthConfig,
  options: { createAnonymous?: boolean } = {},
): Promise<ResolvedSession | undefined> {
  const authorization = request.headers.get('Authorization');
  if (authorization?.startsWith('Bearer ')) {
    const token = authorization.slice('Bearer '.length).trim();
    const payload = await unseal(token, sessionAudience, config);
    const parsed = payload ? sessionFromPayload(payload, 'bearer') : undefined;
    if (!parsed) fail(401, 'Your Foundry session has expired.');
    return parsed;
  }
  const existingCookie = readCookie(request, sessionCookie);
  if (existingCookie) {
    const payload = await unseal(existingCookie, sessionAudience, config);
    const parsed = payload ? sessionFromPayload(payload, 'cookie') : undefined;
    if (parsed) return parsed;
  }
  if (!options.createAnonymous) return undefined;
  const anonymous = await createAnonymousSession(config);
  return {
    subject: anonymous.subject,
    transport: 'cookie',
    setCookie: anonymous.setCookie,
  };
}

export function requireGitToken(session: ResolvedSession | undefined): string {
  if (!session?.gitToken) fail(401, 'Sign in to GitHub to continue.');
  return session.gitToken;
}

export async function signIn(request: Request, config: AuthConfig): Promise<Response> {
  if (!config.GITHUB_CLIENT_ID) fail(503, 'The Git integration is unavailable.');
  const requestUrl = new URL(request.url);
  const mode = requestUrl.searchParams.get('mode');
  const redirectUri = requestUrl.searchParams.get('redirect_uri');
  if (mode === 'native') {
    if (!redirectUri || !nativeRedirectPattern.test(redirectUri)) {
      fail(400, 'The native sign-in redirect URL is invalid.');
    }
  } else if (mode !== null) {
    fail(400, 'Unsupported sign-in mode.');
  }
  const existing = await resolveSession(request, config).catch(() => undefined);
  const anon = existing?.subject.startsWith('anon:') ? existing.subject : existing?.legacySubject;
  const state = random();
  const verifier = random();
  const challenge = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const url = new URL('/login/oauth/authorize', oauthOrigin);
  url.search = new URLSearchParams({
    client_id: config.GITHUB_CLIENT_ID,
    redirect_uri: callback(config.EDITOR_ORIGIN),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    allow_signup: 'false',
  }).toString();
  const sealed = await seal({
    state,
    verifier,
    ...(anon ? { anon } : {}),
    ...(mode === 'native' && redirectUri ? { nativeRedirect: redirectUri } : {}),
  }, stateAudience, stateAge, config);
  return redirect(url.href, [cookie(stateCookie, sealed, stateAge)]);
}

export async function finishSignIn(request: Request, config: AuthConfig, transport: typeof fetch): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const state = await unseal(readCookie(request, stateCookie), stateAudience, config);
  const code = query.get('code');
  if (!code || typeof state?.['state'] !== 'string' || query.get('state') !== state['state'] || typeof state['verifier'] !== 'string') {
    fail(400, 'Sign-in expired or could not be verified. Start again in the editor.');
  }
  if (!config.GITHUB_CLIENT_ID || !config.GITHUB_CLIENT_SECRET) fail(503, 'The Git integration is unavailable.');
  const response = await transport(new URL('/login/oauth/access_token', oauthOrigin), {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: config.GITHUB_CLIENT_ID,
      client_secret: config.GITHUB_CLIENT_SECRET,
      redirect_uri: callback(config.EDITOR_ORIGIN),
      code,
      code_verifier: state['verifier'],
    }),
    redirect: 'manual',
  });
  if (!response.ok) fail(502, 'GitHub could not complete sign-in. Start again in the editor.');
  const payload: unknown = await response.json();
  if (!isRecord(payload) || typeof payload['access_token'] !== 'string' || !/^ghu_\w+$/u.test(payload['access_token'])) {
    fail(401, 'GitHub did not authorize the app. Start sign-in again in the editor.');
  }
  const gitToken = payload['access_token'];
  const expires = payload['expires_in'];
  const gitAge = typeof expires === 'number' && Number.isSafeInteger(expires) && expires > 0 ? Math.min(expires, gitTokenAge) : gitTokenAge;
  const userResponse = await transport(new URL('https://api.github.com/user'), {
    method: 'GET',
    headers: {
      Authorization: 'Bearer ' + gitToken,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TokenFoundry',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'manual',
  });
  if (!userResponse.ok) fail(502, 'GitHub could not verify your account. Start again in the editor.');
  const profile: unknown = await userResponse.json();
  if (!isRecord(profile) || typeof profile['id'] !== 'number' || !Number.isSafeInteger(profile['id']) || profile['id'] <= 0 ||
    typeof profile['login'] !== 'string' || !profile['login']) {
    fail(502, 'GitHub did not return an account identity.');
  }
  const subject = 'github:' + String(profile['id']);
  const anon = typeof state['anon'] === 'string' && anonymousSubjectPattern.test(state['anon']) ? state['anon'] : undefined;
  const sealed = await seal({
    ...(anon ? { anon } : {}),
    gitToken,
    gitExp: Math.floor(Date.now() / 1000) + gitAge,
    login: profile['login'],
  }, sessionAudience, sessionAge, config, subject);
  const nativeRedirect = typeof state['nativeRedirect'] === 'string' && nativeRedirectPattern.test(state['nativeRedirect'])
    ? state['nativeRedirect'] : undefined;
  if (nativeRedirect) {
    return redirect(nativeRedirect + '#token=' + encodeURIComponent(sealed), [cookie(stateCookie, '', 0)]);
  }
  return redirect('/git/ready', [cookie(sessionCookie, sealed, sessionAge), cookie(stateCookie, '', 0)]);
}

export function signOut(): Response {
  return redirect('/', [cookie(sessionCookie, '', 0)]);
}
