import type { CookieOptions } from 'express';

export const AUTH_COOKIE_NAME = 'sp_access_token';

/**
 * ログアウトで IdP（Rete）の `end_session` へ渡す `id_token_hint` の退避先（d1282）。
 *
 * Rete の SSO セッションも終わらせないと、Reference のログイン画面を開いた瞬間に
 * silent SSO で入り直せてしまう（＝ログアウトしたのに戻ってくる）。`id_token` は
 * ログイン時の応答でしか手に入らないので、自前 JWT と同じ寿命で cookie に退避する。
 * 中身は署名済みの JWT で、サーバーだけが読む（httpOnly・フロントへは出さない）。
 */
export const ID_TOKEN_COOKIE_NAME = 'sp_id_token';

/**
 * Auth cookie options.
 *
 * 注意（staging 運用時）:
 * - `NODE_ENV` が `production` 以外（例: `development` のまま staging へ deploy）の場合、
 *   `secure: false` / `sameSite: 'lax'` となり HTTPS 強制が外れる。
 *   staging も HTTPS 終端である場合は `NODE_ENV=production` を必ず設定すること。
 * - 反対に local 開発で HTTPS なし運用が必要なため、`isProduction` 判定を CSP / Caddy 設定とは
 *   独立に保っている。production 判定の唯一のスイッチが NODE_ENV である点を変更する場合は、
 *   `auth/strategies/jwt.strategy.ts` および `main.ts` の cors 設定と必ず併せて見直す。
 */
export function getCookieOptions(): CookieOptions {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'strict' : 'lax',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000, // 1 day
  };
}
