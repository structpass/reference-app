import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * 入場券の失効要求（d1282）。
 *
 * Rete（ID / 認証の正本）のログアウト時に、その利用者の reference 自前入場券
 * （`sp_access_token`）をサーバー側で一括失効させるための機械呼び出し。
 * 引き当てキーは `sub`（= Rete Account.id = OIDC sub = `users.oidc_sub`）。
 * メールは利用者側で変わりうるので使わない。
 */
export class RevokeSessionDto {
  @ApiProperty({
    description: 'Rete Account.id（OIDC sub）。reference の users.oidc_sub と同値',
    example: '8b3f1c2e-0000-4000-8000-000000000000',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sub!: string;
}
