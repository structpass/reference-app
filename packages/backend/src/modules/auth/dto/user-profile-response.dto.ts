import type { UserResponseDto } from '../../users/dto/user-response.dto';

/**
 * GET /auth/me のレスポンス DTO。
 *
 * 利用者 1 人分の公開形は、利用者の作成・更新（`POST /users`・`PUT /users/:id`）が返す形と
 * 同じなので、DTO を複製せず利用者モジュールの {@link UserResponseDto} をそのまま使う
 * （規約 §1 DTO 境界）。
 * 以前はこの DTO が独自に 7 項目を持っていたため、画面が `User` 型で受けて読む
 * `oidcLinked` / `allowOidcLink` / `lastLoginAt` が応答に無く、undefined を静かに読む状態だった。
 * 形を 1 つに寄せることで、片方だけ項目が増える食い違いを構造的に作れなくする。
 * （一覧と詳細は同じ形に `userGroups` を足した `UserWithGroupsResponseDto` を返す。）
 */
export type UserProfileResponseDto = UserResponseDto;
