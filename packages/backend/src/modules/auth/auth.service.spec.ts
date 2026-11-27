import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { toUserResponse } from '../users/users.mapper';
import { makeUserEntity } from '@/__tests__/factories';

const mockUser = makeUserEntity({
  id: 'user-uuid-1',
  name: 'testuser',
  email: 'test@example.com',
  role: UserRole.OF_USER,
  lastLoginAt: null,
});

const mockUsersService = {
  findById: jest.fn(),
  findProfileById: jest.fn(),
};

const mockJwtService = {
  sign: jest.fn(),
};

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: JwtService, useValue: mockJwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);

    jest.clearAllMocks();
  });

  it('サービスが定義されていること', () => {
    expect(service).toBeDefined();
  });

  describe('issueJwt', () => {
    it('{ sub, jti, sver } payload で JWT を発行すること（username/role は載せない）', () => {
      mockJwtService.sign.mockReturnValue('jwt-token');

      const token = service.issueJwt({ id: 'user-uuid-1', sessionVersion: 3 });

      expect(token).toBe('jwt-token');
      expect(mockJwtService.sign).toHaveBeenCalledWith({
        sub: 'user-uuid-1',
        jti: expect.any(String),
        // d1282: 入場券の世代。ログアウトの通知で DB 側が進むと、この世代より古い入場券は弾かれる。
        sver: 3,
      });
    });

    it('世代を持たない User でも 0 で発行する（検査側と同じ基準に揃える）', () => {
      mockJwtService.sign.mockReturnValue('jwt-token');

      service.issueJwt({ id: 'user-uuid-1' });

      expect(mockJwtService.sign).toHaveBeenCalledWith({
        sub: 'user-uuid-1',
        jti: expect.any(String),
        sver: 0,
      });
    });

    it('発行毎に異なる jti を採番すること', () => {
      mockJwtService.sign.mockReturnValue('jwt-token');

      service.issueJwt({ id: 'user-uuid-1' });
      service.issueJwt({ id: 'user-uuid-1' });

      const firstJti = mockJwtService.sign.mock.calls[0][0].jti;
      const secondJti = mockJwtService.sign.mock.calls[1][0].jti;
      expect(firstJti).not.toBe(secondJti);
    });
  });

  describe('getProfile', () => {
    it('ユーザープロフィールを返すこと（passwordHash/username 非含有）', async () => {
      mockUsersService.findProfileById.mockResolvedValue(toUserResponse(mockUser));

      const result = await service.getProfile('user-uuid-1');

      expect(result).toEqual({
        id: mockUser.id,
        email: mockUser.email,
        name: mockUser.name,
        role: mockUser.role,
        status: mockUser.status,
        // 画面が shared の `User` 型で受けて読む項目（以前は応答に無く undefined になっていた）。
        oidcLinked: mockUser.oidcSub !== null,
        allowOidcLink: mockUser.allowOidcLink,
        lastLoginAt: mockUser.lastLoginAt,
        createdAt: mockUser.createdAt,
        updatedAt: mockUser.updatedAt,
      });
      expect(result).not.toHaveProperty('username');
      expect(mockUsersService.findProfileById).toHaveBeenCalledWith('user-uuid-1');
    });

    it('応答の形が利用者の作成・更新の応答（UserResponseDto）と一致すること（d1478）', async () => {
      mockUsersService.findProfileById.mockResolvedValue(toUserResponse(mockUser));

      const profile = await service.getProfile('user-uuid-1');

      // 型の約束（UserProfileResponseDto は UserResponseDto の別名）と実体の応答を同じ鍵集合で比べる。
      // oidcSub / sessionVersion は DTO 境界で公開しない（内部のリンクキー・入場券の世代）。
      expect(Object.keys(profile).sort()).toEqual(
        [
          'id',
          'name',
          'email',
          'role',
          'status',
          'oidcLinked',
          'allowOidcLink',
          'lastLoginAt',
          'createdAt',
          'updatedAt',
        ].sort(),
      );
    });

    it('SSO 未連携の利用者は oidcLinked=false と allowOidcLink の実値を返すこと', async () => {
      mockUsersService.findProfileById.mockResolvedValue(
        toUserResponse(makeUserEntity({ oidcSub: null, allowOidcLink: true, lastLoginAt: null })),
      );

      const profile = await service.getProfile('user-uuid-1');

      expect(profile.oidcLinked).toBe(false);
      expect(profile.allowOidcLink).toBe(true);
      expect(profile.lastLoginAt).toBeNull();
    });

    it('SSO 連携済みの利用者は oidcLinked=true を返し、oidcSub の生値は出さないこと', async () => {
      mockUsersService.findProfileById.mockResolvedValue(
        toUserResponse(makeUserEntity({ oidcSub: 'rete-account-uuid', allowOidcLink: false })),
      );

      const profile = await service.getProfile('user-uuid-1');

      expect(profile.oidcLinked).toBe(true);
      expect(profile).not.toHaveProperty('oidcSub');
    });

    it('ユーザーが見つからない場合にUnauthorizedExceptionをスローすること', async () => {
      mockUsersService.findProfileById.mockResolvedValue(null);

      await expect(service.getProfile('non-existent-id')).rejects.toThrow(UnauthorizedException);
    });
  });
});
