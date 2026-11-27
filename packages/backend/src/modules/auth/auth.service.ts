import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { UsersService } from '../users/users.service';
import { UserProfileResponseDto } from './dto/user-profile-response.dto';

/**
 * reference 自前セッションの JWT payload。
 * SSO 一本化に伴い username / role は載せない。authZ は jwt.strategy が
 * リクエスト毎に DB から引き直す role を使うため、payload に role を持つ必要がない
 * （role 付与/剥奪が即時反映され、トークン再発行が不要になる）。
 */
export interface JwtPayload {
  sub: string;
  jti: string;
  /**
   * 入場券の世代（d1282）。発行時の `users.session_version` を写し、jwt.strategy が
   * DB の現在値と突き合わせる。ログアウトの通知（Rete から・Reference 自身から）で
   * DB 側が +1 されると、この世代より古い入場券はサーバー側で一括失効する。
   * 世代を持たない（この機能より前に発行された）入場券は 0 として扱う。
   */
  sver?: number;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * OIDC callback で確定した user に対し reference 自前の JWT を発行する。
   * 以降のリクエストはこの JWT/cookie で認可を回し、rete には都度問い合わせない（spec §3.1）。
   */
  issueJwt(user: { id: string; sessionVersion?: number }): string {
    const payload: JwtPayload = {
      sub: user.id,
      jti: randomUUID(),
      // 世代を持たない User 型（古い呼び出し）でも 0 で発行し、検査側と同じ基準に揃える。
      sver: user.sessionVersion ?? 0,
    };
    return this.jwtService.sign(payload);
  }

  async getProfile(userId: string): Promise<UserProfileResponseDto> {
    // 応答の形は利用者の作成・更新（`POST /users`・`PUT /users/:id`）が返す `UserResponseDto` に揃える。
    // ここで項目を手で数え直すと、片方だけに項目が増えた時に「型は約束するが応答に無い」状態を
    // 作れてしまう（実測: oidcLinked / allowOidcLink / lastLoginAt が欠け、画面が undefined を
    // 静かに読んでいた）。写像は利用者モジュールの mapper 1 か所に任せる（規約 §1 DTO 境界）。
    const profile = await this.usersService.findProfileById(userId);
    if (!profile) {
      throw new UnauthorizedException('User not found');
    }

    return profile;
  }
}
