import type { PrismaClient } from "./client.js";

/** Link rows are hidden from ordinary bot queries; see linked-bots.ts for what a link is. */
const FILTERED_OPERATIONS = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "aggregate",
  "groupBy",
  "updateMany",
  "deleteMany",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The arguments of a bot query with link rows left out, unless the query names `linkedFromBotId`. */
export function withoutLinkedBots(operation: string, args: unknown): unknown {
  if (!FILTERED_OPERATIONS.has(operation)) return args;
  const base = isPlainObject(args) ? args : {};
  const where = isPlainObject(base.where) ? base.where : {};
  if ("linkedFromBotId" in where) return args;
  return { ...base, where: { ...where, linkedFromBotId: null } };
}

/** An extended client keeps the base client's methods; its type only differs in generics. */
function asClient(extended: unknown): PrismaClient {
  return extended as PrismaClient;
}

export function withLinkedBotsHidden(prisma: PrismaClient): PrismaClient {
  return asClient(
    prisma.$extends({
      query: {
        bot: {
          $allOperations({ operation, args, query }) {
            return query(withoutLinkedBots(operation, args) as typeof args);
          },
        },
      },
    }),
  );
}
