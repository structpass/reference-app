import { AxiosError } from 'axios';
import apiClient from '@/lib/api-client';
import type { PaginationMeta } from '@struct-pass/shared';
import { onObjectTypeCatalogChanged } from './catalog-events';
import {
  invalidateReadCache,
  readCacheKeyGeneration,
  readCached,
  writeReadCache,
} from '@/lib/read-cache';

/** 項目定義（ref-0076 の findByKey レスポンス）。 */
export interface FieldDefResponse {
  id: number;
  objectTypeId: number;
  key: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN';
  required: boolean;
  sortOrder: number;
}

/** 台帳（種別）1 件（ref-0076・findByKey）。 */
export interface ObjectTypeResponse {
  id: number;
  key: string;
  name: string;
  icon: string | null;
  sortOrder: number;
  isPreset: boolean;
  fieldDefs?: FieldDefResponse[];
  /** 項目数（一覧 API だけが添える・d899）。詳細（fieldDefs）を取らなくても一覧に数を出せる。 */
  fieldCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** 台帳新規作成の payload（ref-0096・backend CreateObjectTypeDto）。 */
export interface CreateObjectTypePayload {
  key: string;
  name: string;
  icon?: string;
  sortOrder?: number;
  fieldDefs: Array<{
    key: string;
    label: string;
    type: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN';
    required?: boolean;
  }>;
}

/** 台帳更新の payload（ref-0097・backend UpdateObjectTypeDto・key は不変で body に含めない）。 */
export type UpdateObjectTypePayload = Omit<CreateObjectTypePayload, 'key' | 'icon'> & {
  /** null で任意アイコンを解除する。 */
  icon?: string | null;
};

/** 自由定義データ 1 件（ref-0076・findRecords）。 */
export interface CustomRecordResponse {
  id: number;
  objectTypeId: number;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** 自由定義データの作成 payload（ref-0098・backend CreateCustomRecordDto）。 */
export interface CreateCustomRecordPayload {
  data: Record<string, unknown>;
}

/** 自由定義データの更新 payload（ref-0098・backend UpdateCustomRecordDto）。 */
export type UpdateCustomRecordPayload = CreateCustomRecordPayload;

interface MessageResponse {
  data: { message: string };
}

const objectTypePath = (key: string) => `/object-types/${encodeURIComponent(key)}`;

/**
 * 進行中の catalog 取得（d1418）。同じ瞬間に複数の呼び出し元（左メニュー・権限ガード・
 * 権限マトリクス・台帳一覧）が取りに行くと、1 画面で /object-types が 2〜6 回飛ぶ。
 * 22 画面を続けて開くと既定の上限（30req/60s・経路ごと）に当たり、14 画面目から 429 になる。
 * 取得中の 1 本を共有し、同時に発生した分を 1 回の往復へまとめる。
 *
 * 結果は保持しない（解決したら捨てる）。台帳の作成・編集の直後に取り直す経路がそのまま効く。
 */
let inFlightObjectTypes: Promise<ObjectTypeResponse[]> | null = null;

/**
 * 共有中の取得を捨てる。台帳の作成・編集の通知（invalidateObjectTypeCatalog）と、
 * 試験の後始末（module の状態を持ち越さない）から呼ぶ。
 */
export function resetObjectTypeCatalogShare(): void {
  inFlightObjectTypes = null;
  invalidateReadCache(OBJECT_TYPES_CACHE_KEY);
}

// 台帳の変更通知（catalog-events）が来たら、共有中の取得を捨てる。
onObjectTypeCatalogChanged(resetObjectTypeCatalogShare);

/**
 * catalog 取得の待ち時間の上限（d1418）。共有している 1 本が返らないままだと、以後の
 * 取得がすべてその 1 本を待ち続けるため、要求そのものにも上限を置く（超えたら失敗として
 * 共有を解き、次の呼び出しは新しい往復になる）。
 */
const OBJECT_TYPES_TIMEOUT_MS = 10_000;

/**
 * catalog の控えの寿命（d1434）。開き直すたびに 1 本ずつ積み上がるため、短い寿命で控える。
 * 台帳の作成・編集の通知（invalidateObjectTypeCatalog）が来たら捨てるので、
 * 変更が古いまま残ることはない。
 */
const OBJECT_TYPES_CACHE_TTL_MS = 30_000;
const OBJECT_TYPES_CACHE_KEY = 'catalog:object-types';

/**
 * 台帳一覧をstrictに取得する。呼び出し側がcatalog取得失敗と有効な空配列を区別するため、
 * HTTPエラーと不正なresponse shapeはそのままthrowする。
 *
 * d1418: 同時に呼ばれた分は 1 本の取得を共有する（呼び出し元ごとに往復しない）。
 * ただし `fresh: true`（再読み込み・再試行など「取り直す」と決めた経路）は共有を使わず、
 * 新しい往復にする。共有に相乗りさせると、返っていない古い往復の結果を新しい表示として
 * 受け取ってしまい、取り直した意味が消える。
 *
 * d1470: 捨てた後の取得が、捨てる前の往復の結果を書き戻さないよう、鍵の失効番号を見る
 * （`invalidateReadCache` と同じ扱い・ADR 0056）。番号は全消去でも鍵ごとの削除でも進む
 * ので、全消去（ログアウト）だけを別に比べる必要はない（d1517）。
 */
export function fetchObjectTypesStrict(
  options: { fresh?: boolean } = {},
): Promise<ObjectTypeResponse[]> {
  if (!options.fresh) {
    const cached = readCached<ObjectTypeResponse[]>(
      OBJECT_TYPES_CACHE_KEY,
      OBJECT_TYPES_CACHE_TTL_MS,
    );
    if (cached) return Promise.resolve(cached);
    if (inFlightObjectTypes) return inFlightObjectTypes;
  }
  // 取得を始める時点の失効番号。控えを読む前（寿命切れの捨てを含む）に取ると、寿命切れの直後の
  // 取得が自分の世代の変化で書き戻しを止めてしまい、控えが入らないまま往復だけが増える。
  const startedAt = readCacheKeyGeneration(OBJECT_TYPES_CACHE_KEY);
  const request = apiClient
    .get<{ data: ObjectTypeResponse[] }>('/object-types', { timeout: OBJECT_TYPES_TIMEOUT_MS })
    .then((res) => {
      if (!Array.isArray(res.data.data)) {
        throw new Error('Invalid ObjectType catalog response');
      }
      // 次に開いた時に使い回せるよう控えを置く（変更通知が来たら捨てる）。
      // 捨てられた後に解決した往復は置かない（古い catalog を寿命の分だけ残さない）。
      if (readCacheKeyGeneration(OBJECT_TYPES_CACHE_KEY) === startedAt) {
        writeReadCache(OBJECT_TYPES_CACHE_KEY, res.data.data);
      }
      return res.data.data;
    })
    .finally(() => {
      // 解決・失敗のどちらでも共有を解く（次の取得は新しい往復になる）。
      // fresh で作った往復は共有の枠を上書きしていないので、ここでは触らない。
      if (inFlightObjectTypes === request) inFlightObjectTypes = null;
    });
  if (!options.fresh) inFlightObjectTypes = request;
  return request;
}

/** 台帳を新規作成する（ref-0096・backend POST /object-types）。成功時は作成された台帳を返す。 */
export async function createObjectType(
  payload: CreateObjectTypePayload,
): Promise<ObjectTypeResponse> {
  const res = await apiClient.post<{ data: ObjectTypeResponse }>(`/object-types`, payload);
  return res.data.data;
}

/** 台帳を更新する（ref-0097・backend PUT /object-types/:key・key は不変）。成功時は更新された台帳を返す。 */
export async function updateObjectType(
  key: string,
  payload: UpdateObjectTypePayload,
): Promise<ObjectTypeResponse> {
  const res = await apiClient.put<{ data: ObjectTypeResponse }>(`/object-types/${key}`, payload);
  return res.data.data;
}

/**
 * 台帳の有無。無い（404）と取れなかった（500・ネットワーク断・403）を区別する。
 * 一覧は前者だけ「見つかりませんでした」に倒し、後者は失敗の表示と再試行に分ける（d931）。
 */
export type ObjectTypeLookup =
  | { status: 'ok'; type: ObjectTypeResponse }
  | { status: 'not_found' }
  /** 取れなかった時の元の失敗（元の応答を捨てない・d1519） */
  | { status: 'error'; error: unknown };

/** 台帳をキーで取得し、無い・取れないを区別して返す（一覧フックの取得手順用）。 */
export async function fetchObjectTypeByKeyStrict(key: string): Promise<ObjectTypeLookup> {
  try {
    const res = await apiClient.get<{ data: ObjectTypeResponse }>(objectTypePath(key));
    return { status: 'ok', type: res.data.data };
  } catch (error) {
    if (error instanceof AxiosError && error.response?.status === 404) {
      return { status: 'not_found' };
    }
    return { status: 'error', error };
  }
}

/**
 * 一覧取得の戻り値。成功した 0 件と取得失敗を呼び出し側が区別できる形にする
 * （失敗を null へ畳んで空表示に倒すと、実データがあるのに「データがありません」と断定してしまう）。
 * 404（明細が無い）も取得失敗と混ぜない（d958）。
 */
export type CustomRecordsResult =
  | { status: 'ok'; data: CustomRecordResponse[]; meta: PaginationMeta }
  | { status: 'not_found' }
  /** 取れなかった時の元の失敗（元の応答を捨てない・d1519） */
  | { status: 'error'; error: unknown };

/**
 * 自由定義データの一覧をページング取得する。
 * 404 は status='not_found'、それ以外の失敗は status='error' で返す（空表示へ倒さない）。
 */
export async function fetchCustomRecords(
  key: string,
  page: number,
  limit = 50,
): Promise<CustomRecordsResult> {
  try {
    const res = await apiClient.get<{ data: CustomRecordResponse[]; meta: PaginationMeta }>(
      `${objectTypePath(key)}/records`,
      { params: { page, limit } },
    );
    return { status: 'ok', data: res.data.data, meta: res.data.meta };
  } catch (error) {
    if (error instanceof AxiosError && error.response?.status === 404) {
      return { status: 'not_found' };
    }
    return { status: 'error', error };
  }
}

/** 一覧の取得手順に渡る引数（一覧フックの query と同じ形）。 */
type CustomRecordsQuery = Record<string, string | number>;

/**
 * 一覧フック（useListPage）の取得手順として渡す形（d931）。一覧を持つ画面は取得と状態の
 * 管理を共通フックに任せ、台帳固有の言い回し（この台帳の項目定義と台帳名）だけをここで足す。
 *
 * 項目定義と明細は 1 回の取得でそろえて返す（列と行を別々に待つと、片方だけ届いた中間の姿が
 * 読めてしまう）。台帳が無い時は例外にせず台帳定義 null で返し、画面が「見つかりませんでした」を
 * 出す。台帳の取得に失敗した時と明細の取得に失敗した時は投げる（空の一覧に倒すと、取得失敗が
 * 0 件・無い台帳と見分けられなくなる）。
 */
export interface CustomLedgerListResult {
  data: CustomRecordResponse[];
  meta: PaginationMeta;
  /** 一覧と一緒に届けた台帳定義。一覧フックの res で画面へ渡る */
  res: { ledger: ObjectTypeResponse | null };
}

export function fetchCustomRecordsForList(
  key: string,
): (query: CustomRecordsQuery) => Promise<CustomLedgerListResult> {
  return async (query) => {
    const page = typeof query.page === 'number' ? query.page : 1;
    const limit = typeof query.limit === 'number' ? query.limit : undefined;
    const [lookup, result] = await Promise.all([
      fetchObjectTypeByKeyStrict(key),
      fetchCustomRecords(key, page, limit),
    ]);
    // 元の失敗をそのまま投げる（429 かどうかを呼ぶ側が判定できる・d1519）。
    if (lookup.status === 'error') {
      throw lookup.error ?? new Error('ObjectType fetch failed');
    }
    // d958: 台帳定義が 404 なら、明細側が 404 でも 500 でも「台帳が無い」を優先する。
    // 明細の 404 を取得失敗へ混ぜると、定義も明細も無い（＝消えた台帳）時に画面が
    // 「見つかりませんでした」ではなく「一覧の取得に失敗しました」になり、再試行しても直らない。
    if (lookup.status === 'not_found') {
      const meta: PaginationMeta = {
        total: 0,
        page,
        limit: limit ?? 50,
        totalPages: 0,
      };
      return { data: [], meta, res: { ledger: null } };
    }
    // 定義はあるのに明細が 404 の時は、定義と明細のどちらかが食い違っている（異常）。
    // 「無い」と断定せず取得失敗として扱う（d958 の対照）。取れなかった時は元の失敗を
    // そのまま投げる（429 かどうかを呼ぶ側が判定できる・d1519）。
    if (result.status !== 'ok')
      throw result.status === 'error'
        ? (result.error ?? new Error('Custom records fetch failed'))
        : new Error('Custom records fetch failed');
    // 台帳が無いのに明細だけ出さない（列の無い表を描かない）
    const ledger: ObjectTypeResponse = lookup.type;
    return { data: result.data, meta: result.meta, res: { ledger } };
  };
}

/**
 * 単体取得の戻り値。404（レコード不在・別台帳の ID）と取得失敗を区別する。編集画面は
 * 「見つからない」と「読み込めない」で出す文言が変わるため、両者を畳まない。
 */
export type CustomRecordResult =
  | { status: 'ok'; record: CustomRecordResponse }
  | { status: 'not_found' }
  /** 取れなかった時の元の失敗（元の応答を捨てない・d1519） */
  | { status: 'error'; error: unknown };

/**
 * 自由定義データを 1 件取得する（backend GET /object-types/:key/records/:id）。
 * 一覧のページ窓（skip/take）を経由しないので、2 ページ目以降のレコードでも直接 URL・
 * 再読み込みで取得できる。所属境界（別台帳の ID は 404）は backend 側で判定される。
 */
export async function fetchCustomRecord(
  key: string,
  id: number | string,
): Promise<CustomRecordResult> {
  try {
    const res = await apiClient.get<{ data: CustomRecordResponse }>(
      `${objectTypePath(key)}/records/${encodeURIComponent(String(id))}`,
    );
    return { status: 'ok', record: res.data.data };
  } catch (error) {
    if (error instanceof AxiosError && error.response?.status === 404) {
      return { status: 'not_found' };
    }
    return { status: 'error', error };
  }
}

/** 自由定義データを作成する。成功時は作成されたレコードを返す。 */
export async function createCustomRecord(
  key: string,
  payload: CreateCustomRecordPayload,
): Promise<CustomRecordResponse> {
  const res = await apiClient.post<{ data: CustomRecordResponse }>(
    `${objectTypePath(key)}/records`,
    payload,
  );
  return res.data.data;
}

/** 自由定義データを更新する（data は完全置換）。 */
export async function updateCustomRecord(
  key: string,
  id: number | string,
  payload: UpdateCustomRecordPayload,
): Promise<CustomRecordResponse> {
  const res = await apiClient.put<{ data: CustomRecordResponse }>(
    `${objectTypePath(key)}/records/${encodeURIComponent(String(id))}`,
    payload,
  );
  return res.data.data;
}

/** 自由定義データを削除する。 */
export async function deleteCustomRecord(key: string, id: number | string): Promise<string> {
  const res = await apiClient.delete<MessageResponse>(
    `${objectTypePath(key)}/records/${encodeURIComponent(String(id))}`,
  );
  return res.data.data.message;
}
