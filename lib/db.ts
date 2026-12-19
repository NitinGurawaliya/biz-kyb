// Prisma client singleton (owner: orchestrator, T03).
import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ?? new PrismaClient({ log: ['error'] });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

/** True when a DATABASE_URL is configured (tests and REPLAY mode may run without one). */
export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}
