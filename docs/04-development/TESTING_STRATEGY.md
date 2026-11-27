# テスト戦略

> このドキュメントは、多数のユニット/E2E テストの背景にあるテスト設計方針を説明します。テスト件数は日々変わるため、本ドキュメントでは扱いません（下記「現在のテスト構成」で取得方法を示します）。
> テストの実行コマンドは [DEVELOPMENT_GUIDE.md](./DEVELOPMENT_GUIDE.md) とリポジトリの [README](../../README.md#スクリプト)、TDDの原則は [DEVELOPMENT_METHODOLOGY.md](./DEVELOPMENT_METHODOLOGY.md) を参照してください。

---

## テストの目的

テストは「動作確認」ではなく「変更の安全網」です。

顧客がこの環境を引き受けた後、コードを変更するたびに「壊れていないか」を確認できること。これがテストの最大の価値です。

---

## テストピラミッド

```
        ┌───────┐
        │  E2E  │  少数 — クリティカルパス・API エンドポイント全体
       ┌┴───────┴┐
       │  統合    │  中程度 — 実 DB でしか確かめられない振る舞い（並行性・ロック・保持・移行）
      ┌┴─────────┴┐
      │  ユニット  │  最多 — Service / Controller / コンポーネント
      └───────────┘
```

下層ほど高速・安定・大量。上層ほど低速・不安定リスクあり・少数。

---

## 現在のテスト構成

> 件数はモジュール追加のたびに増えるため、本ドキュメントは件数を保管しない。実数は下記コマンドの実行結果で確認する（実数の二重管理を避け drift を防ぐため）。
>
> - バックエンド: `pnpm --filter @struct-pass/backend test`（ユニット）/ `pnpm --filter @struct-pass/backend test:int`（統合、Docker 起動が前提）/ `pnpm --filter @struct-pass/backend test:e2e`（E2E、DB 起動が前提）
> - フロントエンド: `pnpm --filter @struct-pass/frontend test`（ユニット）/ `pnpm --filter @struct-pass/frontend test:e2e`（E2E、frontend と rete の起動が前提）

件数を「過去に達成した数」として引用しないでください。テストは増減するため、**現在の全件成功の根拠になるのは、その時点で実行して得た結果**だけです。

### バックエンド（Jest）

| 種別           | 対象                                                                        | 実行コマンド                                  |
| -------------- | --------------------------------------------------------------------------- | --------------------------------------------- |
| ユニットテスト | Service, Controller, Guard, Interceptor, Filter, Mapper, Repository         | `pnpm --filter @struct-pass/backend test`     |
| 統合テスト     | 実 DB（Postgres）でしか確かめられない振る舞い（並行性・ロック・保持・移行） | `pnpm --filter @struct-pass/backend test:int` |
| E2E テスト     | API エンドポイント全体（認証、CRUD、権限検証）                              | `pnpm --filter @struct-pass/backend test:e2e` |

**テストファイルの配置**:

- ユニット: `src/**/*.spec.ts`（テスト対象と同じディレクトリ）
- 統合: `test/**/*.int-spec.ts`（`test/jest-integration.json`。1 ファイルずつ順に走らせる）
- E2E: `test/**/*.e2e-spec.ts`（プロジェクトルートの test/ ディレクトリ）

### 統合テスト（test:int）

ユニットでは確かめられない、実際の Postgres を相手にしないと分からない振る舞い（並行性・排他制御・保持期限・マイグレーション）を確かめる層。

- **前提**: Docker（Testcontainers が自分でコンテナを立てる。手元の開発 DB は使わない）。
- **設定**: `packages/backend/test/jest-integration.json`（`*.int-spec.ts` を対象・`maxWorkers: 1`・タイムアウト 180 秒）。
- **CI**: `.github/workflows/deploy.yml` の `integration` ジョブが `test:int` を実行し、配布（deploy）の必須条件に入っている。ジョブは `docker info` で Docker の準備を先に確かめ、「Docker が無い」と「回帰で赤い」を切り分けられるようにしている。
- **何をここへ置くか**: 1 本の要求の正しさはユニットで足りるので持ち込まず、**実 DB でしか確かめられない振る舞い**を置く。具体的には、排他制御（文書ロック・在庫の同時更新）、採番の重複、削除と参照の競合、保持期限の境界、マイグレーションの適用結果（`user-status-migration`）、状態遷移が DB と結合して正しいこと（`user-status-flow`）、取消が在庫を戻すこと（`stock-cancel-quantity`）。

### フロントエンド（Vitest）

| 種別           | 対象                                         |
| -------------- | -------------------------------------------- |
| ユニットテスト | コンポーネント, hooks, utils, バリデーション |
| E2E テスト     | クリティカルパスの画面操作（Playwright）     |

**テストファイルの配置**:

- ユニット: `src/__tests__/**/*.test.tsx`（**tests** ディレクトリに集約）
- E2E: `e2e/**/*.spec.ts`（Playwright。ユニットの実行対象とは別）

---

## カバレッジ方針

### 閾値の正本

閾値の数値はここへ写しません。**各パッケージの設定ファイルを正本**とし、この文書は数値を二重保管しません（写すとランナー更新のたびに片方だけが古くなり、次の読み手が誤った値を信じます）。

| パッケージ | 正本の場所                                                    |
| ---------- | ------------------------------------------------------------- |
| backend    | `packages/backend/package.json` の `jest.coverageThreshold`   |
| frontend   | `packages/frontend/vitest.config.ts` の `coverage.thresholds` |

`shared`（`packages/shared`）には**床を置きません**。DOM を使わない型と定数だけで、試験は「値の形が崩れていないか」を見る錠に近く、率で縛ると分母の作り方だけが問題になります。代わりに `pnpm --filter @struct-pass/shared test` を CI の `test` ジョブで走らせ、試験の型は `pnpm --filter @struct-pass/shared type-check:test` で確かめます（どちらも配線は `scripts/check-ci-wiring.mjs` が照合する）。

CI（`.github/workflows/deploy.yml` の `test` ジョブ）は両パッケージで `test:cov` を実行するため、**設定した床を下回ると CI が失敗します**。床は「目標」ではなく「実測の floor をロックして回帰だけを落とす」ratchet です（frontend の再設定の理由は [ADR 0024](../decisions/0024-vitest4-coverage-reefloor.md)）。したがって指標ごとに値が異なるのが正常で、全指標が同じ値である必要はありません。

### 計測の実装（provider）

床が効くのは、計測そのものが動いている時だけです。**backend は `jest.coverageProvider: "v8"`** を使います（d1370・[ADR 0048](../decisions/0048-backend-coverage-provider-v8.md)）。ts-jest の変換では babel 系の計測（istanbul）が入らず、`--coverage` が「All files 0/0」で成功して床が素通りしていました。v8 は Node 内蔵の計測で、変換器に依存しません。frontend は vitest の `coverage.provider: 'v8'`（既存）。

床は実測を下回る整数（floor 以下）に置きます。回帰だけを落とし、計測の揺れでは落とさないためです。実測からどれだけ下へ置くかはパッケージごとに ADR で決めます（frontend は 1pp 未満へ詰める・ADR 0024、backend は 1〜2pp・ADR 0048）。CI と手元は同じ Node 版（`.nvmrc`）で走らせます。**生成物（`coverage/`・`dist/`）は分母から外します**（製品コードではないため。入ると環境によって「何を測った数字か」が変わります）。

### なぜ 80% を目安にするか

80% は**方針の目安**であり、設定に入っている床そのものではありません。床は実測に合わせて指標ごとに置きます。

- **100% は現実的ではない** — 達成コストが急激に上がり、テストの保守負担が増える
- **60% では不十分** — 主要なパスがカバーされず、変更の安全性が担保できない
- **80% はバランス点** — 主要なビジネスロジックとエッジケースをカバーしつつ、過剰なテストを避ける

床を実測へ寄せる時も、この水準は下げません（下げたのは数値であって水準ではない、という判断は ADR 0024）。
計測方法が変わった時は、数値だけでなく**同じものを測った数字か**を先に確かめます。

### カバレッジの4指標

| 指標           | 意味                     | 重視度                             |
| -------------- | ------------------------ | ---------------------------------- |
| **Statements** | 実行された文の割合       | 基本指標                           |
| **Branches**   | if/else 等の分岐カバー率 | 最重要（エッジケースの漏れを検出） |
| **Functions**  | 呼び出された関数の割合   | デッドコード検出に有効             |
| **Lines**      | 実行された行の割合       | Statements と概ね同じ              |

---

## テストの書き方の方針

### TDD サイクル

```
1. テストを書く（RED）  — 期待する動作を定義
2. テストが失敗することを確認
3. 最小限の実装を書く（GREEN）
4. テストが通ることを確認
5. リファクタリング（IMPROVE）
```

### バックエンドのテストパターン

**Service のユニットテスト**:

- Prisma をモック化し、DB に依存しない
- ビジネスロジック（バリデーション、計算、状態遷移）を検証
- エラーケース（Not Found、権限不足、重複）を網羅

**Controller のユニットテスト**:

- Service をモック化
- リクエストの受け取り・レスポンスの返却を検証
- Guard / Interceptor の適用を確認

**E2E テスト**:

- 実際の DB（テスト用）に接続
- HTTP リクエスト → レスポンスの全体フローを検証
- 認証トークンの取得 → API 呼び出し → レスポンス検証

### フロントエンドのテストパターン

**コンポーネントテスト**:

- レンダリングの確認（必要な要素が表示されるか）
- ユーザー操作のシミュレーション（クリック、入力、送信）
- API モックを使った非同期処理の検証

**hooks テスト**:

- renderHook で独立してテスト
- 状態変更の検証

**バリデーションテスト**:

- Zod スキーマの正常値・異常値を網羅

---

## テストを変更する場合のガイド

| 状況                 | 方針                                                                              |
| -------------------- | --------------------------------------------------------------------------------- |
| **新機能追加**       | テストを先に書く（TDD）。既存テストは変更しない                                   |
| **バグ修正**         | まず再現テストを書く。テストが RED になることを確認してから修正                   |
| **リファクタリング** | 既存テストを変更しない。テストが GREEN のまま完了すれば、動作が変わっていない証拠 |
| **仕様変更**         | テストを先に修正（新仕様を反映）。テストが RED → 実装を修正 → GREEN               |

### テストを消してはいけない場合

- カバレッジを上げるために別のテストに書き換える場合以外
- 「テストが邪魔だから」という理由で消すのは禁止

### テストを消してよい場合

- テスト対象の機能自体が削除された場合
- 重複するテスト（同じ動作を複数のテストで検証している場合）の整理

---

## テスト実行コマンド

```bash
# バックエンド
pnpm --filter @struct-pass/backend test          # ユニットテスト
pnpm --filter @struct-pass/backend test:cov      # カバレッジ付き
pnpm --filter @struct-pass/backend test:int      # 統合テスト（Docker の起動が前提）
pnpm --filter @struct-pass/backend test:e2e      # E2E テスト

# フロントエンド
pnpm --filter @struct-pass/frontend test         # ユニットテスト
pnpm --filter @struct-pass/frontend test:cov     # カバレッジ付き

# 全パッケージ
pnpm test                                        # 全ユニットテスト
pnpm test:cov                                    # 全カバレッジ
```

---

## 関連ドキュメント

| ドキュメント                                               | 内容                             |
| ---------------------------------------------------------- | -------------------------------- |
| [DEVELOPMENT_METHODOLOGY.md](./DEVELOPMENT_METHODOLOGY.md) | TDD の原則、品質チェックの仕組み |
| [DEVELOPMENT_GUIDE.md](./DEVELOPMENT_GUIDE.md)             | 環境構築、開発コマンド           |
| [CONTRIBUTING.md](../../CONTRIBUTING.md)                   | テスト実行手順                   |
