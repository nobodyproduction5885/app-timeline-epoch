import { createEventBus } from "@nobodyworld/events";
import { createLogger } from "@nobodyworld/logging";
import { serializeError } from "@nobodyworld/contracts";

interface EpochEvents {
  "workspace:changed": { reason: string };
  "node:selected": { nodeId: string | null };
  "trail:opened": { startNodeId: string; direction: string };
  "import:completed": { added: number; merged: number };
}

export const logger = createLogger({
  level: "info",
  context: { app: "epoch", surface: "desktop" },
});

export const events = createEventBus<EpochEvents>({
  onListenerError: ({ type, error }) => logger.error("EPOCH event listener failed", error, { type: String(type) }),
});

export function errorMessage(error: unknown): string {
  return serializeError(error).message;
}
