-- 倉庫で絞る伝票一覧を「絞り込み + 既定の並び」の 1 本の索引で賄い、明細から品目を引く条件に索引を張る（d1372）。
--
-- 一覧（入荷・出荷・棚卸）は warehouse_id で絞り、既定で created_at の降順に並べる。
-- 既存の (warehouse_id) だけの索引は絞り込みには効くが並びを決められないため、1 ページ目（20 行）を
-- 出すのにも倉庫に属する全行を読んでから並べ替えていた（実測: 2 万行・倉庫あたり 2 千行の一覧で
-- 321 バッファ、top-N heapsort）。(warehouse_id, created_at) は絞り込みと既定の並びを同じ順序で
-- 持つため、先頭 20 行を読んだ時点で止まる。
--
-- 単独の (warehouse_id) は複合索引の先頭列で代替できる（倉庫だけで絞る問い合わせも同じ索引で引ける）。
-- 二重に持つと書き込みのたびに両方を維持するので、複合索引を作った後に落とす。
--
-- 明細から品目を引く条件（品目一覧の「記録の有無」・d1372）は order_items.product_id を見る。
-- 兄弟 3 表（receiving_lines / shipment_lines / stocktaking_items）には在る索引がここにだけ無く、
-- 5 万行の全件走査になっていた（実測: 617 バッファ・Seq Scan）。
--
-- 本番の表は稼働中でもあるため、索引の作成で書き込みを待たせ続けないよう待ち時間に上限を置く
-- （取れなければ巻き戻り、触る前の状態へ戻る）。同じ DB に 2 度流す・索引だけ先に在る状態でも
-- 失敗しないよう IF NOT EXISTS / IF EXISTS を使う（他の移行と同じ条件）。
BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS "receivings_warehouse_id_created_at_idx"
  ON "receivings"("warehouse_id", "created_at");
CREATE INDEX IF NOT EXISTS "shipments_warehouse_id_created_at_idx"
  ON "shipments"("warehouse_id", "created_at");
CREATE INDEX IF NOT EXISTS "stocktakings_warehouse_id_created_at_idx"
  ON "stocktakings"("warehouse_id", "created_at");
CREATE INDEX IF NOT EXISTS "order_items_product_id_idx" ON "order_items"("product_id");

DROP INDEX IF EXISTS "receivings_warehouse_id_idx";
DROP INDEX IF EXISTS "shipments_warehouse_id_idx";
DROP INDEX IF EXISTS "stocktakings_warehouse_id_idx";

COMMIT;
