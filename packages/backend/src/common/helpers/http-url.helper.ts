/**
 * 遷移先として安全な絶対 http(s) URL か（d1523・rete-auth-0010 item3）。
 *
 * `^https?://` の前方一致では userinfo 偽装（`https://user@evil.com`）で host が別 origin に
 * 化ける経路を素通りさせるため、WHATWG `new URL()` で parse して protocol と userinfo を見る。
 * 起動時の検査（main.ts）と OIDC の遷移先（oidc.service.ts）が同じ判定を使う。
 */

/** parse できて protocol が http(s) の時だけ URL を返す（userinfo は見ない）。 */
export function parseHttpUrl(value: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
}

/** 遷移先として安全な絶対 http(s) URL か（`javascript:` 等を弾く）。 */
export function isHttpUrl(value: string): boolean {
  return parseHttpUrl(value) !== null;
}

/**
 * 外部へ遷移させる URL（OIDC の redirect 先）が、絶対 http(s) URL で userinfo を含まないことを
 * 検証する。設定されている時だけ呼ぶ（未設定は呼び出し側の任意・必須判断に委ねる）。
 */
export function assertRedirectableHttpUrl(name: string, value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute http(s) URL (got: ${value}).`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must start with http:// or https:// (got: ${value}).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${name} must not contain userinfo (user:pass@host) (got: ${value}).`);
  }
}
