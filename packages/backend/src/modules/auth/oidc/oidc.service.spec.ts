import { InternalServerErrorException } from '@nestjs/common';
import * as client from 'openid-client';
import { OidcService } from './oidc.service';

// openid-client は ESM-only（v6）。auto-mock は実体ロードを伴い jest(CJS) で parse エラーになるため、
// factory 形式で必要 export だけを差し替える（実体は一切読み込まれない）。
jest.mock('openid-client', () => ({
  discovery: jest.fn(),
  randomPKCECodeVerifier: jest.fn(),
  calculatePKCECodeChallenge: jest.fn(),
  randomState: jest.fn(),
  randomNonce: jest.fn(),
  buildAuthorizationUrl: jest.fn(),
  buildEndSessionUrl: jest.fn(),
  authorizationCodeGrant: jest.fn(),
  fetchUserInfo: jest.fn(),
  allowInsecureRequests: Symbol('allowInsecureRequests'),
}));

const ENV: Record<string, string> = {
  OIDC_ISSUER: 'http://localhost:3011',
  OIDC_CLIENT_ID: 'reference',
  OIDC_CLIENT_SECRET: 'reference-secret',
  OIDC_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/oidc/callback',
};

/**
 * resetMocks/restoreMocks 環境では jest.fn() 関数そのものが剥がれる。OidcService は getOrThrow を
 * constructor 後の discover → buildAuthRequest パスで参照するため、参照ごと beforeEach で貼り直す
 * ＝ref-0045。
 */
let mockConfigService: { getOrThrow: jest.Mock; get: jest.Mock };

const fakeConfig = { __config: true } as unknown as Awaited<ReturnType<typeof client.discovery>>;

describe('OidcService', () => {
  let service: OidcService;

  beforeEach(() => {
    mockConfigService = {
      getOrThrow: jest.fn((key: string) => {
        const value = ENV[key];
        if (value === undefined) throw new Error(`Missing ${key}`);
        return value;
      }),
      get: jest.fn((key: string) => ENV[key]),
    };
    service = new OidcService(mockConfigService as any);
    (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
    // restoreMocks により buildAuthRequest 系の mock 実装は毎テスト剥がれるので外側 beforeEach で張り直す
    // （ref-0045＝cmn-0215 の横展開。describe 内 beforeEach だと restoreMocks に先回りされて落ちる）。
    (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier-123');
    (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge-abc');
    (client.randomState as jest.Mock).mockReturnValue('state-xyz');
    (client.randomNonce as jest.Mock).mockReturnValue('nonce-xyz');
    (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
      new URL('http://localhost:3011/authorize?client_id=reference'),
    );
  });

  describe('buildAuthRequest', () => {
    it('PKCE/state/nonce を生成し authorize URL を組み立てて返すこと（通常ログイン）', async () => {
      const result = await service.buildAuthRequest();

      expect(result).toEqual({
        url: 'http://localhost:3011/authorize?client_id=reference',
        state: 'state-xyz',
        nonce: 'nonce-xyz',
        codeVerifier: 'verifier-123',
        silent: false,
        returnUrl: undefined,
      });
    });

    it('buildAuthorizationUrl に redirect_uri / scope / S256 challenge / state / nonce を渡すこと', async () => {
      await service.buildAuthRequest();

      expect(client.buildAuthorizationUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.objectContaining({
          redirect_uri: ENV.OIDC_REDIRECT_URI,
          scope: 'openid profile email',
          code_challenge: 'challenge-abc',
          code_challenge_method: 'S256',
          state: 'state-xyz',
          nonce: 'nonce-xyz',
        }),
      );
    });

    it('通常ログインでは prompt を含めずに authorize URL を組み立てること', async () => {
      await service.buildAuthRequest();

      expect(client.buildAuthorizationUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.not.objectContaining({ prompt: expect.anything() }),
      );
    });

    it('silent=true の時は prompt=none を付与して authorize URL を組み立てること', async () => {
      await service.buildAuthRequest({ silent: true });

      expect(client.buildAuthorizationUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.objectContaining({ prompt: 'none' }),
      );
    });

    it('silent=true + returnUrl 指定時は returnUrl を結果に含めること', async () => {
      const result = await service.buildAuthRequest({
        silent: true,
        returnUrl: '/announcements/123',
      });

      expect(result.silent).toBe(true);
      expect(result.returnUrl).toBe('/announcements/123');
    });

    it('discovery 結果をキャッシュし 2 回目は再 discovery しないこと', async () => {
      await service.buildAuthRequest();
      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledTimes(1);
    });

    describe('discovery 失敗時の negative cache（rete-auth-0006: DoS amplifier 対策）', () => {
      it('TTL(5秒)内の再呼び出しは discovery を再起動せず直前の失敗を再 throw すること', async () => {
        (client.discovery as jest.Mock).mockRejectedValueOnce(new Error('rete down'));
        jest.spyOn(Date, 'now').mockReturnValue(1_000);

        await expect(service.buildAuthRequest()).rejects.toThrow('rete down');

        jest.spyOn(Date, 'now').mockReturnValue(1_000 + 4_999);
        await expect(service.buildAuthRequest()).rejects.toThrow('rete down');

        expect(client.discovery).toHaveBeenCalledTimes(1);
      });

      it('TTL(5秒)経過後の呼び出しは discovery を再試行すること（rete 復帰耐性）', async () => {
        (client.discovery as jest.Mock)
          .mockRejectedValueOnce(new Error('rete down'))
          .mockResolvedValueOnce(fakeConfig);
        jest.spyOn(Date, 'now').mockReturnValue(1_000);

        await expect(service.buildAuthRequest()).rejects.toThrow('rete down');

        jest.spyOn(Date, 'now').mockReturnValue(1_000 + 5_000);
        await service.buildAuthRequest();

        expect(client.discovery).toHaveBeenCalledTimes(2);
      });

      it('discovery 成功時は negative cache を残さず従来通り永続キャッシュすること', async () => {
        (client.discovery as jest.Mock)
          .mockRejectedValueOnce(new Error('rete down'))
          .mockResolvedValueOnce(fakeConfig);
        jest.spyOn(Date, 'now').mockReturnValue(1_000);

        await expect(service.buildAuthRequest()).rejects.toThrow('rete down');

        jest.spyOn(Date, 'now').mockReturnValue(1_000 + 5_000);
        await service.buildAuthRequest();
        await service.buildAuthRequest();

        expect(client.discovery).toHaveBeenCalledTimes(2);
      });
    });
  });

  /**
   * ログアウトの end_session 組み立て（d1282 / d1369）。
   *
   * d1369 の受入: 戻り先の設定値を検証し、応答の遷移先を http(s) に限り、IdP 不達時は
   * 上限時間で打ち切って null を返す（ログアウト自体は呼び出し側で成立させる）。
   */
  describe('buildEndSessionUrl', () => {
    const originalReturnTo = ENV.OIDC_POST_LOGOUT_REDIRECT_URI;

    beforeEach(() => {
      (client.buildEndSessionUrl as jest.Mock).mockReturnValue(
        new URL('http://localhost:3011/api/v1/oidc/session/end?id_token_hint=t'),
      );
    });

    afterEach(() => {
      if (originalReturnTo === undefined) delete ENV.OIDC_POST_LOGOUT_REDIRECT_URI;
      else ENV.OIDC_POST_LOGOUT_REDIRECT_URI = originalReturnTo;
    });

    it('id_token が空なら discovery も呼ばず null を返すこと', async () => {
      await expect(service.buildEndSessionUrl('')).resolves.toBeNull();
      expect(client.discovery).not.toHaveBeenCalled();
    });

    it('id_token_hint を渡して end_session URL を返すこと', async () => {
      await expect(service.buildEndSessionUrl('id-token-value')).resolves.toBe(
        'http://localhost:3011/api/v1/oidc/session/end?id_token_hint=t',
      );
      expect(client.buildEndSessionUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.objectContaining({ id_token_hint: 'id-token-value' }),
      );
    });

    it('OIDC_POST_LOGOUT_REDIRECT_URI があれば post_logout_redirect_uri として渡すこと', async () => {
      ENV.OIDC_POST_LOGOUT_REDIRECT_URI = 'https://structpass.example.com/login';

      await service.buildEndSessionUrl('id-token-value');

      expect(client.buildEndSessionUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.objectContaining({
          post_logout_redirect_uri: 'https://structpass.example.com/login',
        }),
      );
    });

    it('OIDC_POST_LOGOUT_REDIRECT_URI が未設定なら post_logout_redirect_uri を付けないこと', async () => {
      delete ENV.OIDC_POST_LOGOUT_REDIRECT_URI;

      await service.buildEndSessionUrl('id-token-value');

      expect(client.buildEndSessionUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.not.objectContaining({ post_logout_redirect_uri: expect.anything() }),
      );
    });

    it('OIDC_POST_LOGOUT_REDIRECT_URI が http(s) でなければ戻り先を付けないこと（d1369）', async () => {
      ENV.OIDC_POST_LOGOUT_REDIRECT_URI = 'javascript:alert(1)';

      const result = await service.buildEndSessionUrl('id-token-value');

      expect(client.buildEndSessionUrl).toHaveBeenCalledWith(
        fakeConfig,
        expect.not.objectContaining({ post_logout_redirect_uri: expect.anything() }),
      );
      expect(result).toBe('http://localhost:3011/api/v1/oidc/session/end?id_token_hint=t');
    });

    it('遷移先が http(s) でなければ null を返すこと（discovery 由来の値をそのまま遷移先にしない・d1369）', async () => {
      (client.buildEndSessionUrl as jest.Mock).mockReturnValue(
        new URL('javascript:alert(1)//end_session'),
      );

      await expect(service.buildEndSessionUrl('id-token-value')).resolves.toBeNull();
    });

    it('discovery 不達なら null を返し、ログアウトを止めないこと', async () => {
      (client.discovery as jest.Mock).mockRejectedValue(new Error('rete down'));

      await expect(service.buildEndSessionUrl('id-token-value')).resolves.toBeNull();
    });

    it('discovery が上限時間（5 秒）を超えて応答しなければ打ち切って null を返すこと（d1369）', async () => {
      jest.useFakeTimers();
      try {
        // 応答しない discovery（IdP 不達で TCP が返らない状態）。
        (client.discovery as jest.Mock).mockReturnValue(new Promise(() => {}));

        const pending = service.buildEndSessionUrl('id-token-value');
        await jest.advanceTimersByTimeAsync(5_000);

        await expect(pending).resolves.toBeNull();
        expect(client.buildEndSessionUrl).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('handleCallback', () => {
    const checks = { state: 'state-xyz', nonce: 'nonce-xyz', codeVerifier: 'verifier-123' };
    const callbackUrl = new URL(
      'http://localhost:3001/api/v1/auth/oidc/callback?code=abc&state=state-xyz',
    );

    function mockTokens(claims: Record<string, unknown>) {
      (client.authorizationCodeGrant as jest.Mock).mockResolvedValue({
        access_token: 'at-123',
        claims: () => claims,
      });
    }

    it('email/name を id_token ではなく UserInfo から取得すること（regression: 空 email 書き込み防止）', async () => {
      // rete（oidc-provider）は安全既定（conformIdTokenClaims）で profile/email を id_token に載せず
      // UserInfo でのみ返す。id_token は sub のみのことがある。
      mockTokens({ sub: 'acc-1' });
      (client.fetchUserInfo as jest.Mock).mockResolvedValue({
        sub: 'acc-1',
        email: 'user@test.com',
        name: '山田 太郎',
      });

      const result = await service.handleCallback(callbackUrl, checks);

      expect(client.fetchUserInfo).toHaveBeenCalledWith(fakeConfig, 'at-123', 'acc-1');
      // d1282: ログアウトの end_session に使う id_token も返す（このモックでは未設定なので空文字）。
      expect(result).toEqual({
        sub: 'acc-1',
        email: 'user@test.com',
        name: '山田 太郎',
        idToken: '',
      });
    });

    it('authorizationCodeGrant に PKCE/state/nonce 検証パラメータを渡すこと', async () => {
      mockTokens({ sub: 'acc-1' });
      (client.fetchUserInfo as jest.Mock).mockResolvedValue({
        sub: 'acc-1',
        email: 'user@test.com',
        name: 'X',
      });

      await service.handleCallback(callbackUrl, checks);

      expect(client.authorizationCodeGrant).toHaveBeenCalledWith(
        fakeConfig,
        callbackUrl,
        expect.objectContaining({
          pkceCodeVerifier: 'verifier-123',
          expectedState: 'state-xyz',
          expectedNonce: 'nonce-xyz',
          idTokenExpected: true,
        }),
      );
    });

    it('UserInfo の name 欠落時は email を表示名に流用すること', async () => {
      mockTokens({ sub: 'acc-1' });
      (client.fetchUserInfo as jest.Mock).mockResolvedValue({
        sub: 'acc-1',
        email: 'user@test.com',
      });

      const result = await service.handleCallback(callbackUrl, checks);

      expect(result.name).toBe('user@test.com');
    });

    it('UserInfo に email が無い場合は InternalServerErrorException をスローすること（空ユーザー生成を防ぐ fail-fast）', async () => {
      mockTokens({ sub: 'acc-1' });
      (client.fetchUserInfo as jest.Mock).mockResolvedValue({ sub: 'acc-1' });

      await expect(service.handleCallback(callbackUrl, checks)).rejects.toThrow(
        InternalServerErrorException,
      );
    });

    it('sub claim が無い場合 UserInfo を呼ばず InternalServerErrorException をスローすること', async () => {
      mockTokens({});

      await expect(service.handleCallback(callbackUrl, checks)).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(client.fetchUserInfo).not.toHaveBeenCalled();
    });

    it('access_token が無い場合 UserInfo を呼ばず InternalServerErrorException をスローすること', async () => {
      (client.authorizationCodeGrant as jest.Mock).mockResolvedValue({
        claims: () => ({ sub: 'acc-1' }),
      });

      await expect(service.handleCallback(callbackUrl, checks)).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(client.fetchUserInfo).not.toHaveBeenCalled();
    });
  });

  /**
   * security-reviewer MED #7: dev insecure 許可（allowInsecureRequests）を localhost/127.0.0.1 限定に狭める。
   * LAN 経由の http issuer（192.168.x.x 等）や LAN 経由のドメイン http は PKCE verifier sniff 余地を
   * 不必要に広げるため、insecure 許可対象外。https の issuer は無関係に insecure 許可対象外。
   */
  describe('discover の insecure 許可 (localhost/127.0.0.1 限定)', () => {
    const originalIssuer = ENV.OIDC_ISSUER;

    afterEach(() => {
      ENV.OIDC_ISSUER = originalIssuer;
    });

    it('localhost の http issuer には allowInsecureRequests を渡す', async () => {
      ENV.OIDC_ISSUER = 'http://localhost:3011';
      // 新しいインスタンスで configPromise をクリア
      service = new OidcService(mockConfigService as any);
      (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
      (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier');
      (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge');
      (client.randomState as jest.Mock).mockReturnValue('state');
      (client.randomNonce as jest.Mock).mockReturnValue('nonce');
      (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
        new URL('http://localhost:3011/authorize'),
      );

      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledTimes(1);
      expect(client.discovery).toHaveBeenCalledWith(
        expect.any(URL),
        expect.any(String),
        expect.any(String),
        undefined,
        expect.objectContaining({ execute: expect.any(Array) }),
      );
    });

    it('127.0.0.1 の http issuer には allowInsecureRequests を渡す', async () => {
      ENV.OIDC_ISSUER = 'http://127.0.0.1:3011';
      service = new OidcService(mockConfigService as any);
      (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
      (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier');
      (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge');
      (client.randomState as jest.Mock).mockReturnValue('state');
      (client.randomNonce as jest.Mock).mockReturnValue('nonce');
      (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
        new URL('http://127.0.0.1:3011/authorize'),
      );

      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledWith(
        expect.any(URL),
        expect.any(String),
        expect.any(String),
        undefined,
        expect.objectContaining({ execute: expect.any(Array) }),
      );
    });

    it('IPv6 loopback [::1] の http issuer には allowInsecureRequests を渡す（L-5: 127.0.0.1 と等価の自ホスト loopback）', async () => {
      ENV.OIDC_ISSUER = 'http://[::1]:3011';
      service = new OidcService(mockConfigService as any);
      (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
      (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier');
      (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge');
      (client.randomState as jest.Mock).mockReturnValue('state');
      (client.randomNonce as jest.Mock).mockReturnValue('nonce');
      (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
        new URL('http://[::1]:3011/authorize'),
      );

      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledTimes(1);
      expect(client.discovery).toHaveBeenCalledWith(
        expect.any(URL),
        expect.any(String),
        expect.any(String),
        undefined,
        expect.objectContaining({ execute: expect.any(Array) }),
      );
    });

    it('LAN の http issuer (192.168.x.x) には allowInsecureRequests を渡さない（PKCE sniff 余地を狭める）', async () => {
      ENV.OIDC_ISSUER = 'http://192.168.1.5:3011';
      service = new OidcService(mockConfigService as any);
      (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
      (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier');
      (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge');
      (client.randomState as jest.Mock).mockReturnValue('state');
      (client.randomNonce as jest.Mock).mockReturnValue('nonce');
      (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
        new URL('http://192.168.1.5:3011/authorize'),
      );

      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledWith(
        expect.any(URL),
        expect.any(String),
        expect.any(String),
        undefined,
        undefined,
      );
    });

    it('LAN 経由のドメイン http (example.com) には allowInsecureRequests を渡さない', async () => {
      ENV.OIDC_ISSUER = 'http://example.com:3011';
      service = new OidcService(mockConfigService as any);
      (client.discovery as jest.Mock).mockResolvedValue(fakeConfig);
      (client.randomPKCECodeVerifier as jest.Mock).mockReturnValue('verifier');
      (client.calculatePKCECodeChallenge as jest.Mock).mockResolvedValue('challenge');
      (client.randomState as jest.Mock).mockReturnValue('state');
      (client.randomNonce as jest.Mock).mockReturnValue('nonce');
      (client.buildAuthorizationUrl as jest.Mock).mockReturnValue(
        new URL('http://example.com:3011/authorize'),
      );

      await service.buildAuthRequest();

      expect(client.discovery).toHaveBeenCalledWith(
        expect.any(URL),
        expect.any(String),
        expect.any(String),
        undefined,
        undefined,
      );
    });
  });
});
