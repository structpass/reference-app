import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 本番 compose（docker-compose.prod.yml）が、backend へ渡すべき env を実際に渡しているかを固定する（d1359）。
 *
 * compose は `environment:` に列挙した変数しかコンテナへ渡さない。`.dockerignore` が `.env` を
 * build context から外しているため、`env_file` で補うこともできない。列挙から 1 行落ちると、
 * `.env.production` に値が入っていても backend には届かず、起動時の検査も通ってしまう
 * （実測: INTEGRATION_SERVICE_TOKEN が無く、Rete からの入場券失効通知が 401 で縮退した）。
 *
 * 値そのものは秘密なので、ここでは「渡していること（`${VAR:-}` / `${VAR:?}` の形）」だけを見る。
 */

const COMPOSE_PATH = join(__dirname, '../../../../../docker-compose.prod.yml');

describe('docker-compose.prod.yml の backend env', () => {
  const content = readFileSync(COMPOSE_PATH, 'utf8');

  /** backend の environment ブロック（`  backend:` から次のサービスまで）を取り出す。 */
  function backendEnvironment(): string {
    const lines = content.split(/\r?\n/);
    const start = lines.findIndex((line) => /^ {2}backend:\s*$/.test(line));
    if (start === -1) return '';
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
        end = i;
        break;
      }
    }
    return lines.slice(start, end).join('\n');
  }

  const backendEnv = backendEnvironment();

  it('backend の environment ブロックがある', () => {
    expect(backendEnv).not.toBe('');
  });

  // d1359: これが無いと、Rete からの入場券失効通知が 401 で縮退する（受口は fail-closed）。
  it('INTEGRATION_SERVICE_TOKEN を backend へ渡している', () => {
    expect(backendEnv).toMatch(
      /^\s+INTEGRATION_SERVICE_TOKEN:\s*\$\{INTEGRATION_SERVICE_TOKEN:-?\}/m,
    );
  });

  // d1369: ログアウト後の戻り先。未設定でもよいが、設定した値が届かないと意味がない。
  it('OIDC_POST_LOGOUT_REDIRECT_URI を backend へ渡している', () => {
    expect(backendEnv).toMatch(
      /^\s+OIDC_POST_LOGOUT_REDIRECT_URI:\s*\$\{OIDC_POST_LOGOUT_REDIRECT_URI:-?\}/m,
    );
  });
});
