export type WashWorkflow = "MOBILE_WASH" | "PICKUP_WASH_RETURN";

export type MobileWashState =
  | "PENDING"
  | "OPERATOR_EN_ROUTE"
  | "ARRIVED"
  | "WASHING"
  | "ISSUE_REPORTED"
  | "COMPLETED"
  | "CANCELLED";

export type PickupWashReturnState =
  | "PENDING"
  | "PICKUP_SCHEDULED"
  | "VEHICLE_COLLECTED"
  | "EXTERNAL_WASH_IN_PROGRESS"
  | "READY_FOR_RETURN"
  | "RETURNING"
  | "ISSUE_REPORTED"
  | "COMPLETED"
  | "CANCELLED";

export type CustodyState = MobileWashState | PickupWashReturnState;

export interface CustodyAuditContext {
  bookingId: string;
  actorId: string;
  reason: string;
  occurredAt: string;
}

export interface CustodyTransitionRecord extends CustodyAuditContext {
  workflow: WashWorkflow;
  from: CustodyState;
  to: CustodyState;
}

export type PersistCustodyTransition = (
  transition: CustodyTransitionRecord,
) => Promise<void>;

export interface CustodyEventPayload {
  bookingId: string;
  workflow: WashWorkflow;
  from: CustodyState;
  to: CustodyState;
  audit: Omit<CustodyAuditContext, "bookingId">;
  note?: string;
}

const transitions: Record<WashWorkflow, Partial<Record<CustodyState, readonly CustodyState[]>>> = {
  MOBILE_WASH: {
    PENDING: ["OPERATOR_EN_ROUTE", "ISSUE_REPORTED", "CANCELLED"],
    OPERATOR_EN_ROUTE: ["ARRIVED", "ISSUE_REPORTED", "CANCELLED"],
    ARRIVED: ["WASHING", "ISSUE_REPORTED", "CANCELLED"],
    WASHING: ["COMPLETED", "ISSUE_REPORTED"],
    ISSUE_REPORTED: ["OPERATOR_EN_ROUTE", "ARRIVED", "WASHING", "CANCELLED"],
  },
  PICKUP_WASH_RETURN: {
    PENDING: ["PICKUP_SCHEDULED", "ISSUE_REPORTED", "CANCELLED"],
    PICKUP_SCHEDULED: ["VEHICLE_COLLECTED", "ISSUE_REPORTED", "CANCELLED"],
    VEHICLE_COLLECTED: ["EXTERNAL_WASH_IN_PROGRESS", "ISSUE_REPORTED"],
    EXTERNAL_WASH_IN_PROGRESS: ["READY_FOR_RETURN", "ISSUE_REPORTED"],
    READY_FOR_RETURN: ["RETURNING", "ISSUE_REPORTED"],
    RETURNING: ["COMPLETED", "ISSUE_REPORTED"],
    ISSUE_REPORTED: [
      "PICKUP_SCHEDULED",
      "VEHICLE_COLLECTED",
      "EXTERNAL_WASH_IN_PROGRESS",
      "READY_FOR_RETURN",
      "RETURNING",
      "CANCELLED",
    ],
  },
};

const statesByWorkflow: Record<WashWorkflow, readonly CustodyState[]> = {
  MOBILE_WASH: [
    "PENDING",
    "OPERATOR_EN_ROUTE",
    "ARRIVED",
    "WASHING",
    "ISSUE_REPORTED",
    "COMPLETED",
    "CANCELLED",
  ],
  PICKUP_WASH_RETURN: [
    "PENDING",
    "PICKUP_SCHEDULED",
    "VEHICLE_COLLECTED",
    "EXTERNAL_WASH_IN_PROGRESS",
    "READY_FOR_RETURN",
    "RETURNING",
    "ISSUE_REPORTED",
    "COMPLETED",
    "CANCELLED",
  ],
};

function isValidAuditContext(
  audit: Omit<CustodyAuditContext, "bookingId">,
): boolean {
  return typeof audit.actorId === "string"
    && audit.actorId.trim() !== ""
    && typeof audit.reason === "string"
    && audit.reason.trim() !== ""
    && typeof audit.occurredAt === "string"
    && Number.isFinite(Date.parse(audit.occurredAt));
}

export function canTransitionCustodyState(
  workflow: WashWorkflow,
  from: CustodyState,
  to: CustodyState,
): boolean {
  return transitions[workflow][from]?.includes(to) ?? false;
}

export async function transitionCustodyState(
  workflow: WashWorkflow,
  from: CustodyState,
  to: CustodyState,
  audit: CustodyAuditContext,
  persistTransition: PersistCustodyTransition,
): Promise<CustodyState> {
  if (!canTransitionCustodyState(workflow, from, to)) {
    throw new Error(`Invalid ${workflow} custody transition: ${from} -> ${to}`);
  }
  if (
    typeof audit.bookingId !== "string"
    || audit.bookingId.trim() === ""
    || !isValidAuditContext(audit)
  ) {
    throw new Error("A valid audit record is required for every custody transition");
  }

  await persistTransition({ workflow, from, to, ...audit });
  return to;
}

export function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

export function validateCustodyPayload(value: unknown): value is CustodyEventPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const payload = value as Record<string, unknown>;
  if (
    typeof payload.bookingId !== "string"
    || payload.bookingId.trim() === ""
    || (payload.workflow !== "MOBILE_WASH" && payload.workflow !== "PICKUP_WASH_RETURN")
    || typeof payload.from !== "string"
    || typeof payload.to !== "string"
    || typeof payload.audit !== "object"
    || payload.audit === null
    || Array.isArray(payload.audit)
  ) {
    return false;
  }

  const audit = payload.audit as Record<string, unknown>;
  if (
    !statesByWorkflow[payload.workflow].includes(payload.from as CustodyState)
    || !statesByWorkflow[payload.workflow].includes(payload.to as CustodyState)
    || !canTransitionCustodyState(
      payload.workflow,
      payload.from as CustodyState,
      payload.to as CustodyState,
    )
    || typeof audit.actorId !== "string"
    || typeof audit.reason !== "string"
    || typeof audit.occurredAt !== "string"
    || !isValidAuditContext({
      actorId: audit.actorId,
      reason: audit.reason,
      occurredAt: audit.occurredAt,
    })
  ) {
    return false;
  }
  if (payload.note !== undefined && (typeof payload.note !== "string" || payload.note.length > 500)) {
    return false;
  }
  return true;
}
