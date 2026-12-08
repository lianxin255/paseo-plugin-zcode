import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "vite-plus/test";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import { FetchAgentTimelineResponseMessageSchema } from "@getpaseo/protocol/messages";

const sessionId = "paseo-session";
const nativeSessionId = "zcode-session";

function syntheticConnector(updates) {
  return () => {
    let agent;
    const readable = new ReadableStream({ start(controller) { agent = controller; } });
    const writable = new WritableStream({
      async write({ id, method, params }) {
        const send = (message) => agent.enqueue({ jsonrpc: "2.0", ...message });
        const reply = (result) => send({ id, result });
        switch (method) {
          case "initialize":
            reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
            break;
          case "session/new":
            reply({ sessionId: nativeSessionId });
            break;
          case "session/load":
          case "session/prompt":
            assert.equal(params.sessionId, nativeSessionId);
            for (const update of updates) {
              send({ method: "session/update", params: { sessionId: nativeSessionId, update } });
            }
            await setImmediate();
            reply(method === "session/load" ? {} : { stopReason: "end_turn" });
            break;
          case "session/close":
            reply({});
            break;
          default:
            assert.fail(`Unexpected ACP request: ${method}`);
        }
      },
    });
    return { readable, writable };
  };
}

async function sendAndWait(connection, input, terminal) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const unsubscribe = connection.onEvent((event) => {
    if (event.type === "request.failed" || event.type === "session.runtime_failed" ||
        (event.type === "session.prompt_result" && event.result.type === "failed")) {
      reject(new Error(`Unexpected provider failure: ${JSON.stringify(event)}`));
    } else if (terminal(event)) {
      resolve(event);
    }
  });
  const timeout = setTimeout(() => reject(new Error(`No terminal event for ${input.type}`)), 2000);
  try {
    await Promise.all([connection.send(input), promise]);
    return await promise;
  } finally {
    clearTimeout(timeout);
    unsubscribe();
  }
}

async function runSession(updates, history) {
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
  const events = [];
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
      assert.equal(terminal.state, "completed");
    }
    return events;
  } finally {
    await connection.close();
  }
}

function timelineItems(events) {
  return events.filter((event) => event.type === "timeline.item").map((event) => {
    assert.equal(event.sessionId, sessionId);
    return event.item;
  });
}

function message(sessionUpdate, text) {
  return { sessionUpdate, content: { type: "text", text } };
}

const historyUpdates = [
  message("user_message_chunk", "Historic request"),
  message("agent_message_chunk", "Historic reply"),
];

test("#2 replays notifications sent before the session/load response, before readiness", async () => {
  const events = await runSession(historyUpdates, "replay");
  const ready = events.findIndex((event) => event.type === "session.ready");
  assert.deepEqual(timelineItems(events.slice(0, ready)).map(({ type, text }) => [type, text]), [
    ["user_message", "Historic request"],
    ["assistant_message", "Historic reply"],
  ]);
  assert.deepEqual(timelineItems(events.slice(ready + 1)), []);
});

test("#2 suppresses the same load notifications when history is skipped", async () => {
  assert.deepEqual(timelineItems(await runSession(historyUpdates, "skip")), []);
});

function toolCall(toolCallId, status, fields = {}) {
  return { sessionUpdate: "tool_call", toolCallId, title: "Background job", status, ...fields };
}

function toolUpdate(toolCallId, fields) {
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

function assertValidTimeline(items) {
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
  assert.ok(result.success, invalidFailedCalls.length > 0
    ? `Timeline rejected: ${invalidFailedCalls.length} failed tool updates have error: null`
    : result.error?.message);
}

for (const [name, history] of [["live", undefined], ["replayed", "replay"]]) {
  test(`#5 validates the entire ${name} timeline with failed background tools`, async () => {
    const items = timelineItems(await runSession(toolUpdates, history));
    assertValidTimeline(items);

    const tools = items.filter((item) => item.type === "tool_call");
    assert.deepEqual(tools.map(({ callId, status }) => [callId, status]), [
      ["background", "running"], ["background", "running"],
      ["background", "failed"], ["background", "failed"], ["background", "failed"],
      ["background", "failed"], ["background", "failed"],
      ["false", "failed"], ["zero", "failed"], ["empty", "failed"], ["completed", "completed"],
    ]);
    assert.deepEqual(tools.slice(0, 2).map((item) => item.error), [null, null]);
    const diagnostic = tools[2].error;
    assert.ok(typeof diagnostic?.message === "string" && diagnostic.message.trim().length > 0);
    assert.deepEqual(tools.slice(3).map((item) => item.error), [
      diagnostic, diagnostic, { message: "Worker vanished" }, { message: "Worker vanished" },
      false, 0, "", null,
    ]);
    assert.equal(items.at(-1)?.text, "The rest of the timeline is readable.");
  });
}
