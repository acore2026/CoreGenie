import { EventEmitter } from "node:events";
import type { RunEvent } from "./submission.ts";

class AgentRunEventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(1_000);
  }

  channel(runId: string) {
    return `agent-run:${runId}`;
  }

  publish(event: RunEvent) {
    this.emit(this.channel(event.runId), event);
  }

  subscribe(runId: string, listener: (event: RunEvent) => void) {
    const channel = this.channel(runId);
    this.on(channel, listener);
    return () => this.off(channel, listener);
  }
}

const agentRunEventBus = new AgentRunEventBus();

export { AgentRunEventBus, agentRunEventBus };
