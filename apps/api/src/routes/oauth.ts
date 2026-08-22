import { Router } from "express";
import { z } from "zod";
import { OAUTH_FRONTEND_URL } from "../config";
import { signSession } from "../auth/jwt";
import {
  buildAuthUrl,
  callbackUrl,
  codeChallenge,
  exchangeCode,
  isProviderConfigured,
  listOAuthProviders,
  makeOAuthCookie,
  newCodeVerifier,
  newNonce,
  newState,
  OAUTH_COOKIE,
  oauthCookieClearOptions,
  oauthCookieOptions,
  parseOAuthCookie,
  parseProvider,
  type OAuthFlow,
  type OAuthProvider,
  validateRedirectTarget,
} from "../auth/oauth";
import { setSessionCookie, wantsToken } from "../auth/session";
import { upsertOAuthUser } from "../storage/users";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const tokenSchema = z.object({
  code: z.string().min(1, "code is required"),
  redirectUri: z.string().url("redirectUri must be a valid URL"),
  codeVerifier: z.string().min(20, "codeVerifier looks too short"),
  state: z.string().optional(),
  nonce: z.string().optional(),
});

/** List which social providers the server is configured for (public). */
router.get("/auth/oauth/providers", (_req, res) => {
  res.json({ providers: listOAuthProviders() });
});

/**
 * Start a web sign-in: redirect the browser to the identity provider with an
 * authorization-code + PKCE request. The state/nonce/verifier and the final
 * redirect target are stored in a signed, short-lived httpOnly cookie.
 */
router.get(
  "/auth/oauth/:provider/start",
  asyncHandler(async (req, res) => {
    const provider = parseProvider(req.params.provider);
    const token = wantsToken(req);
    const redirect = validateRedirectTarget(req.query.redirect as string | undefined, token);
    if (!isProviderConfigured(provider)) {
      throw new HttpError(
        400,
        `Sign-in with ${provider} is not configured on this server. ` +
          "Set the OAUTH_* environment variables (see docs/oauth.md) and restart the API.",
      );
    }
    const flow: OAuthFlow = {
      provider,
      state: newState(),
      nonce: newNonce(),
      verifier: newCodeVerifier(),
      redirect,
    };
    const url = await buildAuthUrl(provider, {
      redirectUri: callbackUrl(provider),
      state: flow.state,
      nonce: flow.nonce,
      codeChallenge: codeChallenge(flow.verifier),
    });
    res.cookie(OAUTH_COOKIE, makeOAuthCookie(flow), oauthCookieOptions());
    res.redirect(302, url);
  }),
);

/** Redirect the browser back to the frontend with a human-readable error. */
function redirectWithError(res: { redirect: (code: number, url: string) => void }, message: string): void {
  const url = new URL("/", OAUTH_FRONTEND_URL);
  url.searchParams.set("oauth", "error");
  url.searchParams.set("reason", message.slice(0, 200));
  res.redirect(302, url.toString());
}

/**
 * OAuth callback (the identity provider redirects the browser here). Always
 * bounces back to the frontend — with the session cookie, or with `?oauth=error`.
 */
router.get(
  "/auth/oauth/:provider/callback",
  asyncHandler(async (req, res) => {
    const provider = parseProvider(req.params.provider);
    const flow = parseOAuthCookie(req.cookies?.[OAUTH_COOKIE]);

    if (!flow || flow.provider !== provider || req.query.state !== flow.state) {
      res.clearCookie(OAUTH_COOKIE, oauthCookieClearOptions());
      redirectWithError(res, "OAuth session expired or invalid — please try again");
      return;
    }

    try {
      let profile = await exchangeCode(provider, {
        code: String(req.query.code ?? ""),
        redirectUri: callbackUrl(provider),
        codeVerifier: flow.verifier,
        state: flow.state,
        nonce: flow.nonce,
      });

      // Apple only sends the user's name on the *first* authorization, as a
      // JSON `user` query parameter on this callback.
      if (provider === "apple" && typeof req.query.user === "string") {
        try {
          const appleUser = JSON.parse(req.query.user) as { name?: { firstName?: string; lastName?: string } };
          const first = appleUser.name?.firstName ?? "";
          const last = appleUser.name?.lastName ?? "";
          if (first || last) profile = { ...profile, name: `${first} ${last}`.trim() };
        } catch {
          // ignore malformed `user` payload
        }
      }

      const user = upsertOAuthUser({
        provider,
        sub: profile.sub,
        email: profile.email,
        emailVerified: profile.emailVerified,
        name: profile.name,
      });
      const token = signSession(user.id, user.role);
      setSessionCookie(res, token);
      res.clearCookie(OAUTH_COOKIE, oauthCookieClearOptions());

      if (flow.redirect.startsWith("http://") || flow.redirect.startsWith("https://")) {
        const url = new URL(flow.redirect);
        url.searchParams.set("oauth", "ok");
        res.redirect(302, url.toString());
        return;
      }
      // Custom scheme (mobile deep link): hand the session token over.
      const deep = new URL(flow.redirect);
      deep.searchParams.set("token", token);
      res.redirect(302, deep.toString());
      return;
    } catch (err) {
      res.clearCookie(OAUTH_COOKIE, oauthCookieClearOptions());
      const message = err instanceof HttpError ? err.message : "OAuth sign-in failed";
      redirectWithError(res, message);
    }
  }),
);

/**
 * Native/mobile exchange endpoint: the app performs the authorization itself
 * (with its own PKCE verifier), then posts the code here to receive
 * `{ user, token }` as JSON. The session cookie is also set for webviews.
 */
router.post(
  "/auth/oauth/:provider/token",
  asyncHandler(async (req, res) => {
    const provider = parseProvider(req.params.provider);
    if (!isProviderConfigured(provider)) {
      throw new HttpError(400, `Sign-in with ${provider} is not configured on this server`);
    }
    const parsed = tokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid token request");

    const profile = await exchangeCode(provider, {
      code: parsed.data.code,
      redirectUri: parsed.data.redirectUri,
      codeVerifier: parsed.data.codeVerifier,
      state: parsed.data.state,
      nonce: parsed.data.nonce,
    });
    const user = upsertOAuthUser({
      provider,
      sub: profile.sub,
      email: profile.email,
      emailVerified: profile.emailVerified,
      name: profile.name,
    });
    const token = signSession(user.id, user.role);
    setSessionCookie(res, token);
    res.json({ user, token });
  }),
);

export default router;
