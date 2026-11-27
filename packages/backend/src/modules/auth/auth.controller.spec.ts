import { ActiveStatus } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtService } from '@nestjs/jwt';
import { TokenDenylistService } from './services/token-denylist.service';
import { OidcService } from './oidc/oidc.service';
import { Response, Request } from 'express';

// openid-client は ESM-only (v6)。OidcService の実体を読み込むと jest (CJS) で parse エラーになるため、
// 依存ごと差し替える（実体は一切読み込まれない・oidc.controller.spec と同型）。
jest.mock('openid-client', () => ({
  discovery: jest.fn(),
  randomPKCECodeVerifier: jest.fn(),
  calculatePKCECodeChallenge: jest.fn(),
  randomState: jest.fn(),
  randomNonce: jest.fn(),
  buildAuthorizationUrl: jest.fn(),
  authorizationCodeGrant: jest.fn(),
  fetchUserInfo: jest.fn(),
  buildEndSessionUrl: jest.fn(),
  allowInsecureRequests: Symbol('allowInsecureRequests'),
}));

// login は SSO 化で撤去。残るは logout（jti revocation・d1282 の SSO 終了）と me（getProfile）。
const mockAuthService = {
  getProfile: jest.fn(),
};

const mockJwtService = {
  verify: jest.fn(),
};

const mockTokenDenylistService = {
  revoke: jest.fn(),
  isRevoked: jest.fn(),
};

const mockOidcService = {
  buildEndSessionUrl: jest.fn(),
};

const mockResponse = {
  cookie: jest.fn(),
  clearCookie: jest.fn(),
} as unknown as Response;

const mockRequest = {
  cookies: {},
  headers: {},
} as unknown as Request;

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: mockAuthService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: TokenDenylistService, useValue: mockTokenDenylistService },
        { provide: OidcService, useValue: mockOidcService },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);

    jest.clearAllMocks();
    mockOidcService.buildEndSessionUrl.mockResolvedValue(null);
  });

  it('コントローラーが定義されていること', () => {
    expect(controller).toBeDefined();
  });

  describe('logout', () => {
    it('ログアウト成功メッセージを返すこと', async () => {
      const result = await controller.logout(mockRequest, mockResponse);

      expect(result).toEqual({
        success: true,
        data: { message: 'Logged out successfully', logoutUrl: null },
      });
    });

    // d1282: Reference 自身のログアウトでも Rete の SSO セッションを終わらせる。
    it('id_token が退避されていれば end_session の URL を返し、cookie を消すこと', async () => {
      const reqWithIdToken = {
        cookies: { sp_access_token: 'some-token', sp_id_token: 'id-token-value' },
        headers: {},
      } as unknown as Request;
      mockJwtService.verify.mockReturnValue({ jti: 'test-jti', exp: 1711929600 });
      mockTokenDenylistService.revoke.mockResolvedValue(undefined);
      mockOidcService.buildEndSessionUrl.mockResolvedValue(
        'https://idp.example.com/end_session?x=1',
      );

      const result = await controller.logout(reqWithIdToken, mockResponse);

      expect(mockOidcService.buildEndSessionUrl).toHaveBeenCalledWith('id-token-value');
      expect(result.data.logoutUrl).toBe('https://idp.example.com/end_session?x=1');
      expect(mockResponse.clearCookie).toHaveBeenCalledWith(
        'sp_id_token',
        expect.objectContaining({ httpOnly: true }),
      );
    });

    it('id_token が無ければ end_session を組み立てず、ログアウトは成立すること', async () => {
      const result = await controller.logout(mockRequest, mockResponse);

      expect(mockOidcService.buildEndSessionUrl).not.toHaveBeenCalled();
      expect(result.data.logoutUrl).toBeNull();
    });

    it('end_session を組み立てられなくてもログアウトは成立すること（IdP 不達）', async () => {
      const reqWithIdToken = {
        cookies: { sp_id_token: 'id-token-value' },
        headers: {},
      } as unknown as Request;
      mockOidcService.buildEndSessionUrl.mockResolvedValue(null);

      const result = await controller.logout(reqWithIdToken, mockResponse);

      expect(result.success).toBe(true);
      expect(result.data.logoutUrl).toBeNull();
      expect(mockResponse.clearCookie).toHaveBeenCalledWith(
        'sp_access_token',
        expect.objectContaining({ path: '/' }),
      );
    });

    it('トークンにjtiとexpがある場合、tokenDenylistService.revokeが呼ばれること', async () => {
      const reqWithCookie = {
        cookies: { sp_access_token: 'some-token' },
        headers: {},
      } as unknown as Request;
      mockJwtService.verify.mockReturnValue({ jti: 'test-jti', exp: 1711929600 });
      mockTokenDenylistService.revoke.mockResolvedValue(undefined);

      await controller.logout(reqWithCookie, mockResponse);

      expect(mockJwtService.verify).toHaveBeenCalledWith('some-token');
      expect(mockTokenDenylistService.revoke).toHaveBeenCalledWith(
        'test-jti',
        new Date(1711929600 * 1000),
      );
    });

    it('トークンの検証に失敗しても、clearCookieが呼ばれること', async () => {
      const reqWithCookie = {
        cookies: { sp_access_token: 'invalid-token' },
        headers: {},
      } as unknown as Request;
      mockJwtService.verify.mockImplementation(() => {
        throw new Error('invalid token');
      });

      await controller.logout(reqWithCookie, mockResponse);

      expect(mockResponse.clearCookie).toHaveBeenCalledWith(
        'sp_access_token',
        expect.objectContaining({ path: '/', httpOnly: true }),
      );
    });

    it('res.clearCookieがsp_access_tokenキーで呼ばれること', async () => {
      await controller.logout(mockRequest, mockResponse);

      expect(mockResponse.clearCookie).toHaveBeenCalledWith(
        'sp_access_token',
        expect.objectContaining({ path: '/', httpOnly: true }),
      );
    });

    it('Cookie内にトークンがない場合でも正常にレスポンスを返すこと', async () => {
      const emptyReq = {
        cookies: {},
        headers: {},
      } as unknown as Request;

      const result = await controller.logout(emptyReq, mockResponse);

      expect(result).toEqual({
        success: true,
        data: { message: 'Logged out successfully', logoutUrl: null },
      });
      expect(mockTokenDenylistService.revoke).not.toHaveBeenCalled();
    });
  });

  describe('getProfile (me)', () => {
    it('ユーザープロフィールを返すこと', async () => {
      // 応答の形は service が返す `UserResponseDto`（利用者の作成・更新と同じ 10 項目）。
      const profile = {
        id: 'user-1',
        name: 'testuser',
        email: 'test@example.com',
        role: 'OF_USER',
        status: ActiveStatus.ACTIVE,
        oidcLinked: false,
        allowOidcLink: false,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockAuthService.getProfile.mockResolvedValue(profile);

      const result = await controller.getProfile('user-1');

      expect(result).toEqual({ success: true, data: profile });
      expect(mockAuthService.getProfile).toHaveBeenCalledWith('user-1');
    });

    it('AuthServiceがスローした例外がそのまま伝播すること', async () => {
      mockAuthService.getProfile.mockRejectedValue(new Error('User not found'));

      await expect(controller.getProfile('bad-id')).rejects.toThrow('User not found');
    });
  });
});
