const REASONS: Array<[RegExp, string]> = [
  [/database-url-missing\.invalid/i, "database_url_missing"],
  [/database-url-invalid\.invalid/i, "database_url_invalid"],
  [/was denied access|does not exist on the database server/i, "database_access_denied"],
  [/environment variable not found|resolved to an empty string/i, "database_url_missing"],
  [/must start with the protocol|error parsing connection string|invalid port|invalid database string/i, "database_url_invalid"],
  [/tenant or user not found|tenant\/user/i, "database_user_unknown"],
  [/authentication failed|password authentication/i, "database_password_rejected"],
  [/can't reach database server|timed out/i, "database_unreachable"],
  [/query engine/i, "prisma_engine_missing"],
  [/does not exist in the current database/i, "database_schema_outdated"],
];

/** Fixed label for logs. Prisma messages can contain connection details, so never log them. */
export function databaseErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return REASONS.find(([pattern]) => pattern.test(message))?.[1] ?? "database_error_unknown";
}
