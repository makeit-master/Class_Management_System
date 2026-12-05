import { AsyncLocalStorage } from "node:async_hooks";

export const auditActor = new AsyncLocalStorage<{
  id: string;
  fullName: string;
}>();
