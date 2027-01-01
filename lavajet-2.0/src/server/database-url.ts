/**
 * Prisma 7 hands the address to `pg`, which fills anything missing with localhost. A missing or broken
 * address becomes one of these hosts instead, so the first query fails and the log names the cause.
 */
export function databaseConnectionString(value = process.env.DATABASE_URL): string {
  if (!value) return "postgresql://database-url-missing.invalid/none";
  return /^postgres(ql)?:\/\//.test(value) && URL.canParse(value)
    ? value
    : "postgresql://database-url-invalid.invalid/none";
}
