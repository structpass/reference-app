/**
 * CI ワークフローのジョブの `needs:` を配列にする（d1523）。
 *
 * 読むのは次の 4 形式（YAML の全構文ではなく、ジョブの依存だけを見る）:
 *   needs: test
 *   needs: [test, integration]
 *   needs:
 *     - test
 *     - integration
 *   needs:
 *     [
 *       test,
 *       integration,
 *     ]
 * 前後のコメント行は無視する。
 */
export function parseNeeds(jobText) {
  const lines = String(jobText ?? '').split(/\r?\n/);
  const at = lines.findIndex((line) => /^\s{4}needs:\s*/.test(line));
  if (at < 0) return [];

  const inline = lines[at].replace(/^\s{4}needs:\s*/, '').trim();
  const rest = lines.slice(at + 1);

  // `needs:` の後ろに値が続く形式（1 行・複数行の `[ ... ]` の両方）。
  if (inline) {
    if (!inline.startsWith('[') || inline.includes(']'))
      return splitList(inline.replace(/\s+#.*$/, ''));
    const parts = [inline];
    for (const line of rest) {
      parts.push(line.trim());
      if (line.includes(']')) break;
    }
    return splitList(parts.join(' '));
  }

  // `needs:` の次から始まる形式（`[ ... ]` か `- 名前` の並び）。
  const meaningful = rest.filter((line) => line.trim() && !/^\s*#/.test(line));
  if (meaningful.length === 0) return [];
  if (meaningful[0].trim().startsWith('[')) {
    const parts = [];
    for (const line of meaningful) {
      parts.push(line.trim());
      if (line.includes(']')) break;
    }
    return splitList(parts.join(' '));
  }

  const names = [];
  for (const line of rest) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s{5,}/.test(line)) break;
    const match = /^\s*-\s*(\S+)\s*$/.exec(line);
    if (match) names.push(match[1]);
  }
  return names;
}

function splitList(raw) {
  return raw
    .replace(/^\[|\]$/g, '')
    .split(/[,\s]+/)
    .map((name) => name.trim())
    .filter(Boolean);
}
