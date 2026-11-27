/**
 * ジョブの `needs:` の読み方（d1523）。
 *
 * 3 本の検査スクリプトが同じ解釈を使う。形式ごとの読み取りをここで固定する。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNeeds } from './workflow-needs.mjs';

const job = (needsLines) =>
  ['  deploy:', '    runs-on: ubuntu-latest', ...needsLines, ''].join('\n');

test('needs が無ければ空', () => {
  assert.deepEqual(parseNeeds(job(['    steps:'])), []);
});

test('1 行の単体（needs: test）', () => {
  assert.deepEqual(parseNeeds(job(['    needs: test'])), ['test']);
});

test('1 行の配列（needs: [test, integration]）', () => {
  assert.deepEqual(parseNeeds(job(['    needs: [test, integration]'])), ['test', 'integration']);
});

test('複数行の配列（needs: の次の行から [ ... ]）', () => {
  const lines = [
    '    needs:',
    '      [',
    '        prepare_public_candidate,',
    '        test,',
    '      ]',
  ];
  assert.deepEqual(parseNeeds(job(lines)), ['prepare_public_candidate', 'test']);
});

test('複数行のリスト（needs: の次の行から - 名前）', () => {
  const lines = ['    needs:', '      - test', '      - integration'];
  assert.deepEqual(parseNeeds(job(lines)), ['test', 'integration']);
});

test('コメント行は読み飛ばす', () => {
  const lines = ['    needs:', '      # 依存', '      - test'];
  assert.deepEqual(parseNeeds(job(lines)), ['test']);
});

test('ジョブの次のキーで終わる（後続ジョブの needs を混ぜない）', () => {
  const text = [
    '  deploy:',
    '    needs: test',
    '    steps: []',
    '  health:',
    '    needs: deploy',
    '    steps: []',
  ].join('\n');
  assert.deepEqual(parseNeeds(text), ['test']);
});

test('複数行配列は閉じ括弧で止まり、後続ジョブを取り込まない', () => {
  const text = [
    '  publish:',
    '    needs:',
    '      [',
    '        deploy,',
    '        health,',
    '      ]',
    '    runs-on: ubuntu-latest',
    '  cleanup:',
    '    needs: publish',
  ].join('\n');
  assert.deepEqual(parseNeeds(text), ['deploy', 'health']);
});

test('1 行の後ろのコメントは依存名に混ぜない', () => {
  assert.deepEqual(parseNeeds(job(['    needs: test # 先行ジョブ'])), ['test']);
});
