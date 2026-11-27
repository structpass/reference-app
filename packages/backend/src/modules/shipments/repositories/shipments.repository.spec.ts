import { ShipmentsRepository } from './shipments.repository';
import { describeRepositoryTxIdentity } from '@/__tests__/helpers/repository-tx-identity';

/**
 * 出荷 repository の tx 委譲検証。出荷確定は在庫減算を伴うため、明細削除・親更新が
 * Service の runInTransaction と同一 tx に乗ること（oversell を生む偽原子性でないこと）を守る。
 */
describeRepositoryTxIdentity({
  repoName: 'ShipmentsRepository',
  RepoClass: ShipmentsRepository,
  models: { shipment: ['update', 'findFirst'], shipmentLine: ['deleteMany'] },
  cases: [
    {
      label: 'lockByIdWithLinesInTx は tx.$queryRaw で対象行を FOR UPDATE する',
      txFunction: '$queryRaw',
      invoke: (r, tx) => r.lockByIdWithLinesInTx(tx as never, 1 as never),
      expectedArg: [expect.anything(), 1],
      expectedSqlIncludes: 'FOR UPDATE',
    },
    {
      label: 'lockByIdWithProductInTx（確定）も tx.$queryRaw で対象行を FOR UPDATE する',
      txFunction: '$queryRaw',
      invoke: (r, tx) => r.lockByIdWithProductInTx(tx as never, 1 as never),
      expectedArg: [expect.anything(), 1],
      expectedSqlIncludes: 'FOR UPDATE',
    },
    {
      label: 'deleteLinesInTx は tx.shipmentLine.deleteMany を使う',
      txModel: 'shipmentLine',
      txOp: 'deleteMany',
      invoke: (r, tx) => r.deleteLinesInTx(tx as never, 1 as never),
      expectedArg: { where: { shipmentId: 1 } },
    },
    {
      label: 'updateInTx は tx.shipment.update を使う',
      txModel: 'shipment',
      txOp: 'update',
      invoke: (r, tx) => r.updateInTx(tx as never, 1 as never, { status: 'CONFIRMED' } as never),
      expectedArg: expect.objectContaining({ where: { id: 1 } }),
    },
    {
      label: 'updateStatusInTx は tx.shipment.update を使う',
      txModel: 'shipment',
      txOp: 'update',
      invoke: (r, tx) => r.updateStatusInTx(tx as never, 1 as never, 'CONFIRMED' as never),
      expectedArg: expect.objectContaining({ where: { id: 1 }, data: { status: 'CONFIRMED' } }),
    },
    {
      label: 'softDeleteInTx は tx.shipment.update を使う',
      txModel: 'shipment',
      txOp: 'update',
      invoke: (r, tx) => r.softDeleteInTx(tx as never, 1 as never),
      expectedArg: expect.objectContaining({ where: { id: 1 } }),
    },
  ],
});

/**
 * 明細に商品（名前・コード・単位）を載せる指定（d1477・d1520）。
 *
 * 在庫不足の警告は「どの商品が足りないか」を人が読める形で返す必要があり、商品 ID だけでは
 * 画面で分からない。読み取りの 3 経路（参照・一覧・確定のロック）が同じ指定を取ることを固定する。
 */
describe('ShipmentsRepository 明細の商品（d1520）', () => {
  const productSelect = { id: true, name: true, code: true, unit: true };

  function makePrisma() {
    return {
      shipment: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn(),
    };
  }

  it('findByIdWithRelations は明細と商品の名前・コード・単位を取る', async () => {
    const prisma = makePrisma();
    const repo = new ShipmentsRepository(prisma as never);

    await repo.findByIdWithRelations(1);

    const call = prisma.shipment.findFirst.mock.calls[0][0];
    expect(call.include.lines.include.product.select).toEqual(productSelect);
  });

  it('findManyPaginated も一覧の明細に商品を載せる', async () => {
    const prisma = makePrisma();
    const repo = new ShipmentsRepository(prisma as never);

    await repo.findManyPaginated({ page: 1, limit: 20 } as never);

    const call = prisma.shipment.findMany.mock.calls[0][0];
    expect(call.include.lines.include.product.select).toEqual(productSelect);
  });

  it('lockByIdWithProductInTx は商品を載せる（確定の在庫不足の警告を人が読める形で返す）', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      shipment: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const repo = new ShipmentsRepository({ shipment: {}, $transaction: jest.fn() } as never);

    await repo.lockByIdWithProductInTx(tx as never, 1);

    const call = tx.shipment.findFirst.mock.calls[0][0];
    expect(call.include.lines.include.product.select).toEqual(productSelect);
  });

  it('lockByIdWithLinesInTx は商品を読まない（確定以外の経路で余分に読まない・d1523）', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      shipment: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const repo = new ShipmentsRepository({ shipment: {}, $transaction: jest.fn() } as never);

    await repo.lockByIdWithLinesInTx(tx as never, 1);

    const call = tx.shipment.findFirst.mock.calls[0][0];
    expect(call.include).toEqual({ lines: true });
  });
});
