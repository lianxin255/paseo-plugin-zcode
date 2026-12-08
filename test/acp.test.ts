import { setImmediate } from "node:timers/promises";
import type { SessionUpdate, ToolCall, ToolCallUpdate } from "@agentclientprotocol/sdk";
import type { AcpConnector, AcpStreamMessage } from "@getpaseo/plugin/server/acp";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderInput,
  ProviderTimelineItem,
} from "@getpaseo/plugin/server/provider";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import { FetchAgentTimelineResponseMessageSchema } from "@getpaseo/protocol/messages";
import { describe, expect, it } from "vite-plus/test";

const sessionId = "paseo-session";
const nativeSessionId = "zcode-session";

function syntheticConnector(updates: readonly SessionUpdate[]): AcpConnector {
  return () => {
    let agent: ReadableStreamDefaultController<AcpStreamMessage>;
    const readable = new ReadableStream<AcpStreamMessage>({
      start(controller) {
        agent = controller;
      },
    });
    const writable = new WritableStream<AcpStreamMessage>({
      async write(request) {
        if (!("method" in request) || !("id" in request)) {
          throw new Error(`Unexpected ACP message: ${JSON.stringify(request)}`);
        }
        const { id, method, params } = request;
        const reply = (result: unknown) => agent.enqueue({ jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
            break;
          case "session/new":
            reply({ sessionId: nativeSessionId });
            break;
          case "session/load":
          case "session/prompt":
            expect(params).toHaveProperty("sessionId", nativeSessionId);
            for (const update of updates) {
              agent.enqueue({
                jsonrpc: "2.0",
                method: "session/update",
                params: { sessionId: nativeSessionId, update },
              });
            }
            await setImmediate();
            reply(method === "session/load" ? {} : { stopReason: "end_turn" });
            break;
          case "session/close":
            reply({});
            break;
          default:
            throw new Error(`Unexpected ACP request: ${method}`);
        }
      },
    });
    return { readable, writable };
  };
}

async function sendAndWait(
  connection: ProviderConnection,
  input: ProviderInput,
  terminal: (event: ProviderEvent) => boolean,
) {
  let cleanup: (() => void) | undefined;
  const pendingEvent = new Promise<ProviderEvent>((resolve, reject) => {
    const unsubscribe = connection.onEvent((event) => {
      if (event.type === "request.failed" || event.type === "session.runtime_failed" ||
          (event.type === "session.prompt_result" && event.result.type === "failed")) {
        reject(new Error(`Unexpected provider failure: ${JSON.stringify(event)}`));
      } else if (terminal(event)) {
        resolve(event);
      }
    });
    const timeout = setTimeout(() => reject(new Error(`No terminal event for ${input.type}`)), 2000);
    cleanup = () => {
      clearTimeout(timeout);
      unsubscribe();
    };
  });
  try {
    const [, event] = await Promise.all([connection.send(input), pendingEvent]);
    return event;
  } finally {
    cleanup?.();
  }
}

async function runSession(
  updates: readonly SessionUpdate[],
  history?: Extract<ProviderInput, { type: "session.open" }>["history"],
) {
  const registration = runAcpProvider({
    id: "zcode",
    label: "ZCode",
    connector: syntheticConnector(updates),
    acpOptions: { startupTimeoutMs: 2000 },
  });
  const connection = await registration.connect({
    versions: [1],
    capabilities: ["session.persistence", "prompt.message"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await sendAndWait(connection, {
      type: "session.open",
      requestId: "open",
      sessionId,
      history: history ?? "skip",
      config: { cwd: process.cwd(), env: {}, mcpServers: {}, settings: {}, persist: true },
      ...(history && { persistence: { version: 1, data: { sessionId: nativeSessionId } } }),
    }, (event) => event.type === "session.ready" && event.requestId === "open");
    if (!history) {
      const terminal = await sendAndWait(connection, {
        type: "session.prompt",
        sessionId,
        prompt: {
          clientMessageId: "live",
          delivery: "auto",
          input: { type: "message", content: [{ type: "text", text: "Run background job" }] },
        },
      }, (event) => event.type === "session.turn" && event.state !== "started");
      expect(terminal).toHaveProperty("state", "completed");
    }
    return events;
  } finally {
    await connection.close();
  }
}

function timelineItems(events: readonly ProviderEvent[]) {
  return events.filter((event) => event.type === "timeline.item").map((event) => {
    expect(event.sessionId).toBe(sessionId);
    return event.item;
  });
}

function message(sessionUpdate: "user_message_chunk" | "agent_message_chunk", text: string): SessionUpdate {
  return { sessionUpdate, content: { type: "text", text } };
}

const historyUpdates = [
  message("user_message_chunk", "Historic request"),
  message("agent_message_chunk", "Historic reply"),
];

function toolCall(
  toolCallId: string,
  status: ToolCall["status"],
  fields: Omit<ToolCall, "toolCallId" | "title" | "status"> = {},
): SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId, title: "Background job", status, ...fields };
}

function toolUpdate(toolCallId: string, fields: Omit<ToolCallUpdate, "toolCallId">): SessionUpdate {
  return { sessionUpdate: "tool_call_update", toolCallId, ...fields };
}

const toolUpdates = [
  toolCall("background", "pending"),
  toolUpdate("background", { status: "in_progress" }),
  toolUpdate("background", { status: "failed" }),
  toolUpdate("background", { status: "failed", rawOutput: null }),
  toolUpdate("background", { title: "Background job reported a failure" }),
  toolUpdate("background", { rawOutput: { message: "Worker vanished" } }),
  toolUpdate("background", { title: "Background job provided diagnostics" }),
  toolCall("false", "failed", { rawOutput: false }),
  toolCall("zero", "failed", { rawOutput: 0 }),
  toolCall("empty", "failed", { rawOutput: "" }),
  toolCall("completed", "completed", { rawOutput: null }),
  message("agent_message_chunk", "The rest of the timeline is readable."),
];

function expectValidTimeline(items: readonly ProviderTimelineItem[]) {
  const entries = items.map((item, index) => ({
    provider: "zcode",
    item,
    timestamp: "2026-01-01T00:00:00.000Z",
    seqStart: index + 1,
    seqEnd: index + 1,
    sourceSeqRanges: [{ startSeq: index + 1, endSeq: index + 1 }],
    collapsed: [],
  }));
  const result = FetchAgentTimelineResponseMessageSchema.safeParse({
    type: "fetch_agent_timeline_response",
    payload: {
      requestId: "fetch",
      agentId: sessionId,
      agent: null,
      direction: "tail",
      projection: "projected",
      epoch: "test",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: entries.length, nextSeq: entries.length + 1 },
      startCursor: null,
      endCursor: null,
      hasOlder: false,
      hasNewer: false,
      entries,
      error: null,
    },
  });
  const invalidFailedCalls = items.filter((item) =>
    item.type === "tool_call" && item.status === "failed" && item.error === null);
  expect(result.success, invalidFailedCalls.length > 0
    ? `Timeline rejected: ${invalidFailedCalls.length} failed tool updates have error: null`
    : result.error?.message).toBe(true);
}

describe("ACP integration", () => {
  it("#2 replays notifications sent before the session/load response, before readiness", async () => {
    const events = await runSession(historyUpdates, "replay");
    const ready = events.findIndex((event) => event.type === "session.ready");
    expect(ready).toBeGreaterThanOrEqual(0);
    expect(timelineItems(events.slice(0, ready)).map((item) => [
      item.type, "text" in item ? item.text : undefined,
    ])).toStrictEqual([
      ["user_message", "Historic request"],
      ["assistant_message", "Historic reply"],
    ]);
    expect(timelineItems(events.slice(ready + 1))).toStrictEqual([]);
  });

  it("#2 suppresses the same load notifications when history is skipped", async () => {
    expect(timelineItems(await runSession(historyUpdates, "skip"))).toStrictEqual([]);
  });

  it.each([["live", undefined], ["replayed", "replay"]] as const)(
    "#5 validates the entire %s timeline with failed background tools",
    async (_name, history) => {
      const items = timelineItems(await runSession(toolUpdates, history));
      expectValidTimeline(items);

      const tools = items.filter((item) => item.type === "tool_call");
      expect(tools.map(({ callId, status }) => [callId, status])).toStrictEqual([
        ["background", "running"], ["background", "running"],
        ["background", "failed"], ["background", "failed"], ["background", "failed"],
        ["background", "failed"], ["background", "failed"],
        ["false", "failed"], ["zero", "failed"], ["empty", "failed"], ["completed", "completed"],
      ]);
      expect(tools.slice(0, 2).map((item) => item.error)).toStrictEqual([null, null]);
      const diagnostic = tools[2].error;
      expect(diagnostic).toHaveProperty("message", expect.stringMatching(/\S/));
      expect(tools.slice(3).map((item) => item.error)).toStrictEqual([
        diagnostic, diagnostic, { message: "Worker vanished" }, { message: "Worker vanished" },
        false, 0, "", null,
      ]);
      expect(items.at(-1)).toHaveProperty("text", "The rest of the timeline is readable.");
    },
  );
});
