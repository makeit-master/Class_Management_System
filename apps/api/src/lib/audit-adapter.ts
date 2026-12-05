import { PrismaPg } from "@prisma/adapter-pg";
import { auditActor } from "./audit-context.js";

type Adapter = Awaited<ReturnType<PrismaPg["connect"]>>;
type Transaction = Awaited<ReturnType<Adapter["startTransaction"]>>;
type Query = Parameters<Adapter["queryRaw"]>[0];

const command = (sql: string): Query => ({ sql, args: [], argTypes: [] });

async function rollback(tx: Transaction) {
  try {
    await tx.executeRaw(command("ROLLBACK"));
  } finally {
    await tx.rollback();
  }
}

export class AuditedPrismaPg extends PrismaPg {
  override async connect() {
    const adapter = await super.connect();
    const start = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => {
      const tx = await start(isolationLevel);
      const actor = auditActor.getStore();
      if (!actor) return tx;
      try {
        await tx.queryRaw({
          sql: "SELECT set_config('classflow.actor_id', $1, true), set_config('classflow.actor_name', $2, true)",
          args: [actor.id, actor.fullName],
          argTypes: [
            { scalarType: "string", arity: "scalar" },
            { scalarType: "string", arity: "scalar" },
          ],
        });
        return tx;
      } catch (error) {
        await rollback(tx);
        throw error;
      }
    };

    function withActor<T>(
      execute: (query: Query) => Promise<T>,
      inTransaction: (tx: Transaction, query: Query) => Promise<T>,
    ) {
      return async (query: Query) => {
        // Direct Prisma mutations may bypass startTransaction. Use a local
        // setting on their connection. CTEs can also contain mutations.
        if (
          !auditActor.getStore() ||
          !/^\s*(?:INSERT|UPDATE|DELETE|MERGE|WITH)\b/i.test(query.sql)
        )
          return execute(query);
        const tx = await adapter.startTransaction();
        let result: T;
        try {
          result = await inTransaction(tx, query);
          await tx.executeRaw(command("COMMIT"));
        } catch (error) {
          await rollback(tx);
          throw error;
        }
        await tx.commit();
        return result;
      };
    }
    adapter.queryRaw = withActor(adapter.queryRaw.bind(adapter), (tx, query) =>
      tx.queryRaw(query),
    );
    adapter.executeRaw = withActor(
      adapter.executeRaw.bind(adapter),
      (tx, query) => tx.executeRaw(query),
    );
    return adapter;
  }
}
