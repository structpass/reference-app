import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as client from 'openid-client';

/**
 * rete（OIDC IdP）に対する RP として、Authorization Code Flow（PKCE + state + nonce）を実行する。
 *
 * 設計（spec §3.3 / §6）:
 * - rete を identity の Single Source of Truth とし、reference は OIDC token を**初回認証時のみ**消費する。
 * - 以降のセッションは reference 自前の JWT/cookie（{@link AuthService.issueJwt}）で回す。
 * - openid-client は ESM-only（v6）。本 service 経由でのみ参照し、unit test では `jest.mock('openid-client')` する。
 */
export interface OidcClaims {
  sub: string;
  email: string;
  name: string;
  /**
   * ログアウト（end_session）の `id_token_hint` に使う id_token（d1282）。
   * 取得できなかった時は空文字（ログアウトは自前セッションの破棄だけになる）。
   */
  idToken: string;
}

export interface OidcAuthRequest {
  /** rete /authorize への遷移先 URL */
  url: string;
  /** callback で検証するため署名 cookie に退避する値 */
  state: string;
  nonce: string;
  codeVerifier: string;
  /** silent フロー（`prompt=none`）か。通常ログインは false */
  silent: boolean;
  /** silent フロー時の戻り先（FE 側パス）。callback 成功時にリダイレクト */
  returnUrl?: string;
}

/**
 * buildAuthRequest に渡せる追加パラメータ。
 * - silent=true のとき `prompt=none` を付与し rete セッション生存を問い合わせる。
 *   rete セッション切れなら callback 失敗→通常の login へ落ちる（無限ループ抑止）。
 * - returnUrl は silent 用。silent 成功時に FE が元いたページへ戻る。
 */
export interface BuildAuthRequestOptions {
  silent?: boolean;
  returnUrl?: string;
}

// discovery 失敗直後の連打抑止 TTL（rete-auth-0006: DoS amplifier 対策）。
const DISCOVERY_NEGATIVE_CACHE_TTL_MS = 5000;

// ログアウト（end_session）の組み立てに許す待ち時間の上限（d1369）。
// openid-client の HTTP timeout 既定は 30 秒で、IdP 不達時にログアウトが最大 30 秒止まる。
// ログアウトは「必ず成立させる」操作なので、SSO セッション終了（end_session URL）は短く切って諦め、
// 自前セッションの破棄＋フロント既定の遷移（Rete ログイン画面）へ落とす。
// ログイン側（discovery / token 交換）の待ちはここでは変えない（遅い IdP でもログインは成立させる）。
const END_SESSION_TIMEOUT_MS = 5000;

/**
 * promise に上限時間を付け、超過したら reject する。
 * 元の promise は捨てずにハンドラを付けたままにする（遅れて reject しても unhandled rejection にしない）。
 */
function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 遷移先として安全な絶対 http(s) URL か（`javascript:` 等を弾く・d1369）。 */
function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);
  // discovery 結果（Configuration）を 1 度だけ取得してキャッシュ。失敗時は null に戻し次回再試行を許す。
  private configPromise: ReturnType<typeof client.discovery> | null = null;
  // 直近の discovery 失敗（negative cache）。TTL 内の再呼び出しは discovery を起動せずこれを再 throw する。
  private lastDiscoveryFailure: { error: unknown; failedAt: number } | null = null;

  constructor(private readonly configService: ConfigService) {}

  private get redirectUri(): string {
    return this.configService.getOrThrow<string>('OIDC_REDIRECT_URI');
  }

  private getConfig(): ReturnType<typeof client.discovery> {
    if (!this.configPromise) {
      if (
        this.lastDiscoveryFailure &&
        Date.now() - this.lastDiscoveryFailure.failedAt < DISCOVERY_NEGATIVE_CACHE_TTL_MS
      ) {
        // TTL 内は discovery を起動せず直前の失敗を再 throw（rete 障害中の連打を防ぐ）。
        this.logger.warn('OIDC discovery: negative cache 内のため再試行をスキップ');
        return Promise.reject(this.lastDiscoveryFailure.error);
      }
      this.configPromise = this.discover()
        .then((config) => {
          this.lastDiscoveryFailure = null;
          return config;
        })
        .catch((err) => {
          // 失敗を永続キャッシュしない（rete 復帰後に再 discovery 可能にする・operational-policy §依存障害）。
          // ただし TTL 内の連打だけは negative cache で防ぐ。
          this.configPromise = null;
          this.lastDiscoveryFailure = { error: err, failedAt: Date.now() };
          throw err;
        });
    }
    return this.configPromise;
  }

  private discover(): ReturnType<typeof client.discovery> {
    const issuer = this.configService.getOrThrow<string>('OIDC_ISSUER');
    const clientId = this.configService.getOrThrow<string>('OIDC_CLIENT_ID');
    const clientSecret = this.configService.getOrThrow<string>('OIDC_CLIENT_SECRET');
    const issuerUrl = new URL(issuer);
    // dev では rete issuer が http のため HTTPS 強制を外す。production は https 必須のまま維持。
    // ただし LAN 越しの http issuer（例: 192.168.x.x）でも通ってしまうと PKCE verifier を sniff される
    // 余地が出るので、loopback（localhost / 127.0.0.1 / IPv6 [::1]）のみに限定する
    // （rete 以外の LAN 経由 dev は .env を https 化する）。
    // WHATWG URL は IPv6 host を `new URL('http://[::1]:3011').hostname === '[::1]'`（ブラケット付き）で
    // 返すため、比較前にブラケットを剥がす。[::1] は 127.0.0.1 と同じ自ホスト loopback なので、既存の
    // 127.0.0.1 許可と等価に dev insecure 許可対象に含める（L-1/L-5）。
    const issuerHost = issuerUrl.hostname.replace(/^\[|\]$/g, '');
    const isLocalIssuer =
      issuerHost === 'localhost' || issuerHost === '127.0.0.1' || issuerHost === '::1';
    const allowInsecure =
      process.env.NODE_ENV !== 'production' && issuerUrl.protocol === 'http:' && isLocalIssuer;
    const options = allowInsecure ? { execute: [client.allowInsecureRequests] } : undefined;
    this.logger.log(
      `OIDC discovery: ${issuerUrl.origin}${allowInsecure ? ' (insecure allowed, localhost only)' : ''}`,
    );
    return client.discovery(issuerUrl, clientId, clientSecret, undefined, options);
  }

  /**
   * ログイン開始: PKCE/state/nonce を生成し、rete /authorize への URL を組み立てる。
   *
   * silent=true を渡すと `prompt=none` を付与し、rete セッションが生きていれば
   * callback まで無瞬断で再認証できるフローになる（silent SSO）。controller は silent 成功時に
   * 別途保存済みの returnUrl へリダイレクトする責務を持つ。
   */
  async buildAuthRequest(options: BuildAuthRequestOptions = {}): Promise<OidcAuthRequest> {
    const config = await this.getConfig();
    const codeVerifier = client.randomPKCECodeVerifier();
    const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
    const state = client.randomState();
    const nonce = client.randomNonce();
    // openid-client v6 の buildAuthorizationUrl は Record<string, string> | URLSearchParams を受ける。
    // 型は公開エクスポートされていないので Record で組み、prompt は silent 時のみ追加する。
    const params: Record<string, string> = {
      redirect_uri: this.redirectUri,
      scope: 'openid profile email',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
      nonce,
    };
    if (options.silent) {
      // OIDC §3.1.2.1 prompt=none: IdP セッション切れなら error=login_required で callback に戻る。
      // controller 側はこのエラーを通常の login へフォールバックさせる（無限ループ防止）。
      params.prompt = 'none';
    }
    const url = client.buildAuthorizationUrl(config, params);
    return {
      url: url.href,
      state,
      nonce,
      codeVerifier,
      silent: !!options.silent,
      returnUrl: options.returnUrl,
    };
  }

  /**
   * ログアウト用の `end_session` URL を組み立てる（d1282）。
   *
   * Rete（IdP）の SSO セッションを終わらせないと、Reference のログイン画面を開いた瞬間に
   * silent SSO で入り直せてしまう。`id_token_hint` はログイン時に受け取った id_token を使う。
   * `post_logout_redirect_uri` は env（`OIDC_POST_LOGOUT_REDIRECT_URI`）がある時だけ付け、
   * 無ければ provider の完了画面で終わる（Rete 側の登録が無い時に拒否されるのを避ける）。
   *
   * 失敗（discovery 不達など）は null を返す。呼び出し側は自前セッションの破棄だけを行い、
   * フロントは従来どおり Rete のログイン画面へ移る（ログアウト自体は必ず成立させる）。
   * 待ち時間は END_SESSION_TIMEOUT_MS で打ち切り、戻り先・遷移先は http(s) に限る（d1369）。
   */
  async buildEndSessionUrl(idToken: string): Promise<string | null> {
    if (!idToken) return null;
    try {
      const config = await withDeadline(this.getConfig(), END_SESSION_TIMEOUT_MS);
      // 戻り先（post_logout_redirect_uri）は起動時に main.ts が検証するが、service を単体で使う経路でも
      // 危険スキームを IdP へ渡さないよう、ここでも http(s) だけを通す（多層防御）。
      const configured = (
        this.configService.get<string>('OIDC_POST_LOGOUT_REDIRECT_URI') ?? ''
      ).trim();
      const returnTo = configured.length > 0 && isHttpUrl(configured) ? configured : '';
      if (configured.length > 0 && returnTo.length === 0) {
        this.logger.warn('OIDC_POST_LOGOUT_REDIRECT_URI が http(s) でないため戻り先を付けない');
      }
      const url = client.buildEndSessionUrl(config, {
        id_token_hint: idToken,
        ...(returnTo ? { post_logout_redirect_uri: returnTo } : {}),
      });
      // 遷移先は discovery（IdP のメタデータ）由来なので、フロントの window.location.href へ渡す前に
      // http(s) を確かめる（javascript: 等を遷移先にしない・d1369）。
      if (!isHttpUrl(url.href)) {
        this.logger.warn('OIDC end_session の遷移先が http(s) でないため使わない');
        return null;
      }
      return url.href;
    } catch (err) {
      // discovery 不達・設定不備はログアウトを止めない（名前だけ残し、URL は返さない）。
      this.logger.warn(
        `OIDC end_session の組み立てに失敗: ${err instanceof Error ? err.name : 'UnknownError'}`,
      );
      return null;
    }
  }

  /**
   * callback: code を token 交換し、profile claims（sub/email/name）を取り出す。
   * state / nonce / PKCE の整合は openid-client が検証する（不一致は throw）。
   *
   * email/name は **UserInfo endpoint** から取得する。rete（oidc-provider）は OIDC 安全既定
   * （conformIdTokenClaims）により、access_token を発行する code flow では profile/email を
   * id_token に載せず UserInfo でのみ返す。そのため id_token の claims だけでは email が空になり、
   * 空 email で User を作って unique 衝突する（spec §4.1）。
   */
  async handleCallback(
    callbackUrl: URL,
    checks: { state: string; nonce: string; codeVerifier: string },
  ): Promise<OidcClaims> {
    const config = await this.getConfig();
    // RFC 9207（iss mix-up 防御）: callback の `iss` は openid-client v6 が authorizationCodeGrant →
    // oauth4webapi.validateAuthResponse 内で discovery 済み as.issuer と自動照合する（present なら一致必須、
    // AS が authorization_response_iss_parameter_supported を出すなら iss 自体が必須）。controller が iss を
    // allow-list に載せて callbackUrl へ転送するのは、この自動検証へ iss を届けるため。
    // v6 の AuthorizationCodeGrantChecks に expectedIssuer オプションは無く、明示指定は不要
    // （渡すと excess-property の型エラー）。
    const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: checks.codeVerifier,
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims?.sub) {
      throw new InternalServerErrorException('OIDC id_token に sub claim がありません');
    }
    if (!tokens.access_token) {
      // UserInfo は Bearer access_token が必須。code flow では必ず返るが、欠落時は loud に失敗させる。
      throw new InternalServerErrorException('OIDC token 応答に access_token がありません');
    }
    // sub の一致は fetchUserInfo が検証する（userinfo.sub !== expectedSubject なら throw）。
    const userInfo = await client.fetchUserInfo(config, tokens.access_token, claims.sub);
    const email = typeof userInfo.email === 'string' ? userInfo.email.trim() : '';
    if (!email) {
      // email が取れない＝空 User 生成 → email unique 衝突の温床。loud に失敗させる（spec §4.1）。
      throw new InternalServerErrorException('OIDC UserInfo に email claim がありません');
    }
    // name claim 欠落時は email を表示名に流用（spec §4.1）。
    const name =
      typeof userInfo.name === 'string' && userInfo.name.trim().length > 0 ? userInfo.name : email;
    // d1282: ログアウトで Rete の end_session へ渡す id_token_hint。取れなくてもログインは成立させる。
    return { sub: claims.sub, email, name, idToken: tokens.id_token ?? '' };
  }
}
