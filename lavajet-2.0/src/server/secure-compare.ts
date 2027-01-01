import { secureWebhookSecretEqual } from "./webhook-auth";

export function secureCompare(left: string, right: string): boolean {
  return secureWebhookSecretEqual(left, right);
}
