import { Test, TestingModule } from '@nestjs/testing';
import { ServiceTokenGuard } from '../../common/guards';
import { AuthIntegrationController } from './auth.integration.controller';
import { UsersService } from '../users/users.service';

/**
 * d1282: Rete のログアウト通知を受ける失効受口（`integration/auth/session-revocations`）。
 * - 正しい要求は sub の世代（session_version）を進める
 * - 対象が居ない（0 行）でも成功として返す（Rete のログアウトを止めない）
 * - 機械認証（ServiceTokenGuard）で守られる（未設定・不一致は 401・fail-closed）は
 *   service-token.guard.spec.ts が担う。ここでは controller がガードを外していないことを見る。
 */
const mockBump = jest.fn();

const mockUsersService = {
  bumpSessionVersionByOidcSub: mockBump,
} as unknown as UsersService;

describe('AuthIntegrationController（d1282）', () => {
  let controller: AuthIntegrationController;

  beforeEach(async () => {
    mockBump.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthIntegrationController],
      providers: [{ provide: UsersService, useValue: mockUsersService }],
    })
      .overrideGuard(ServiceTokenGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(AuthIntegrationController);
  });

  it('sub の世代を進めて本文なしで返す（204）', async () => {
    mockBump.mockResolvedValue(1);

    await expect(controller.revoke({ sub: 'acc-1' })).resolves.toBeUndefined();

    expect(mockBump).toHaveBeenCalledWith('acc-1');
  });

  it('対象の利用者が居なくても成功として返す（Rete のログアウトを止めない）', async () => {
    mockBump.mockResolvedValue(0);

    await expect(controller.revoke({ sub: 'unknown' })).resolves.toBeUndefined();
  });

  it('機械認証のガードを外していない（利用者 JWT の系統に載せない）', () => {
    // @UseGuards(ServiceTokenGuard) が controller のメタデータに載っていること。
    const guards = Reflect.getMetadata('__guards__', AuthIntegrationController);
    expect(guards).toEqual([ServiceTokenGuard]);
  });

  it('公開（@Public）にして global の JwtAuthGuard を通さない', () => {
    // 機械呼び出しはユーザー JWT を持たないため、@Public が無いと受口へ到達できない。
    const isPublic = Reflect.getMetadata('is-public', AuthIntegrationController);
    expect(isPublic).toBe(true);
  });
});
