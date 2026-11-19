import { Controller, HttpCode, HttpStatus, Post, Body, UseGuards, Logger } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiHeader } from '@nestjs/swagger';
import { ServiceTokenGuard } from '../../common/guards';
import { Public } from '../../common/decorators';
import { UsersService } from '../users/users.service';
import { RevokeSessionDto } from './dto/revoke-session.dto';

/**
 * 入場券の失効受口（d1282・機械呼び出し専用）。
 *
 * Rete のログアウトで、その利用者の reference 自前 JWT（`sp_access_token`・最長 1 日）を
 * サーバー側で一括失効させる。jti を 1 枚ずつ列挙する形にしないのは、JWT は自己完結で
 * DB に入場券そのもの（jti の一覧）を持たないため。代わりに `users.session_version` を +1 し、
 * jwt.strategy が入場券の `sver` と突き合わせて古い世代を弾く。
 *
 * - `@Public()` + `@UseGuards(ServiceTokenGuard)`: 利用者 JWT ではなく共有 credential
 *   （`x-service-token`）で守る。既存の `integration/object-types` と同じ系統に置き、
 *   ユーザー認証と機械認証を混在させない。env 未設定なら fail-closed（受口は常に拒否）。
 * - **冪等**: 同じ sub の失効要求が重複しても、世代が進むだけで安全側（入場券は既に無効）。
 *   行が無い（未ログイン・削除済み）sub は 204 を返す（Rete 側のログアウトを止めない）。
 * - 応答は 204（本文なし）。`sub` はログに出さない（§2 の規律に合わせ、件数だけ warn する）。
 */
@ApiTags('integration')
@Public()
@UseGuards(ServiceTokenGuard)
@Controller('integration/auth')
export class AuthIntegrationController {
  private readonly logger = new Logger(AuthIntegrationController.name);

  constructor(private readonly usersService: UsersService) {}

  /**
   * `sub` の入場券を失効させる（`users.session_version` を +1）。
   * 対象の利用者が居なくても成功として返す（受口は「要求を受けた」事実だけを返す）。
   */
  @Post('session-revocations')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '入場券の失効（機械認証・サービス間連携用）' })
  @ApiHeader({ name: 'x-service-token', description: '共有 credential（secret 扱い）' })
  async revoke(@Body() dto: RevokeSessionDto): Promise<void> {
    const updated = await this.usersService.bumpSessionVersionByOidcSub(dto.sub);
    if (updated === 0) {
      // 未ログイン（reference にまだ来ていない）・削除済み。失効させる入場券が無いだけなので成功扱い。
      this.logger.warn('入場券の失効要求: 対象の利用者が見つからないため何もしない');
    }
  }
}
