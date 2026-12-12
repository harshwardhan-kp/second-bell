import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("MCP server: tools listed, matching works, send blocked without approval", async () => {
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StdioClientTransport({ command: "node", args: ["mcp/server.js"] }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["assignments_publish", "match_scribes", "messaging_read_replies", "messaging_send_mock", "roster_query", "timetable_get_session"]);
  const m = await client.callTool({ name: "match_scribes", arguments: { session_id: "MA201-AM", open_request_ids: ["R1", "R2"], cancelled_volunteer_ids: ["V0"] } });
  assert.deepEqual(JSON.parse(m.content[0].text).pairs, { R2: "V1", R1: "V2" });
  const send = await client.callTool({ name: "messaging_send_mock", arguments: { approval_id: "A1", volunteer_id: "V1", text: "hi" } });
  assert.equal(send.isError, true);
  await client.close();
});
