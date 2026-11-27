import { assertRedirectableHttpUrl, isHttpUrl, parseHttpUrl } from './http-url.helper';

/**
 * 遷移先 URL の判定（d1523）。
 *
 * 起動時の検査（main.ts）と OIDC の遷移先（oidc.service.ts）が同じ判定を使う。ここでは
 * 「通る形」「弾く形」「エラーの文面」を固定し、片側だけの変更で判定がずれないようにする。
 */
describe('http-url.helper', () => {
  describe('isHttpUrl', () => {
    it.each(['https://structpass.example.com/login', 'http://localhost:3000', 'HTTPS://A.example'])(
      'http(s) の絶対 URL は true（%s）',
      (value) => {
        expect(isHttpUrl(value)).toBe(true);
      },
    );

    it.each([
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//attacker.example',
      'sso.example.com',
      '',
    ])('http(s) 以外・相対は false（%s）', (value) => {
      expect(isHttpUrl(value)).toBe(false);
    });
  });

  describe('parseHttpUrl', () => {
    it('http(s) は parse した URL を返す（userinfo は判定しない）', () => {
      const parsed = parseHttpUrl('https://user:pass@evil.example.test/login');
      expect(parsed?.host).toBe('evil.example.test');
      expect(parsed?.protocol).toBe('https:');
    });

    it('http(s) 以外は null', () => {
      expect(parseHttpUrl('ftp://example.test')).toBeNull();
      expect(parseHttpUrl('not a url')).toBeNull();
    });
  });

  describe('assertRedirectableHttpUrl', () => {
    it('絶対 http(s) URL は通す', () => {
      expect(() =>
        assertRedirectableHttpUrl('OIDC_FRONTEND_URL', 'https://structpass.example.com/login'),
      ).not.toThrow();
    });

    it('parse できない値は「絶対 http(s) URL」として弾く', () => {
      expect(() => assertRedirectableHttpUrl('OIDC_FRONTEND_URL', '//attacker.example')).toThrow(
        /OIDC_FRONTEND_URL must be an absolute http\(s\) URL/,
      );
      expect(() => assertRedirectableHttpUrl('OIDC_FRONTEND_URL', 'sso.example.com')).toThrow(
        /OIDC_FRONTEND_URL must be an absolute http\(s\) URL/,
      );
    });

    it('http(s) 以外の scheme は「http:// か https://」として弾く', () => {
      expect(() => assertRedirectableHttpUrl('OIDC_FRONTEND_URL', 'javascript:alert(1)')).toThrow(
        /OIDC_FRONTEND_URL must start with http:\/\/ or https:\/\//,
      );
      expect(() => assertRedirectableHttpUrl('OIDC_FRONTEND_URL', 'data:text/html,x')).toThrow(
        /must start with http:\/\/ or https:\/\//,
      );
    });

    it('userinfo 付きは弾く（host 偽装の経路）', () => {
      expect(() =>
        assertRedirectableHttpUrl('OIDC_FRONTEND_URL', 'https://user@evil.example.test'),
      ).toThrow(/must not contain userinfo/);
    });
  });
});
