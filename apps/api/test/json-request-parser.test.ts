import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { buildApi } from "../src/server.js";

test("JSON request parsing distinguishes malformed input from internal failures", async t => {
  let databaseCalls = 0;
  let handlerCalls = 0;
  const unusedDatabase = async () => { databaseCalls++; throw new Error("Unexpected database call"); };
  const server = buildApi({
    pool: { query: unusedDatabase, connect: unusedDatabase } as unknown as Pool,
    authenticateStaff: async () => ({
      organizationId: "11111111-1111-4111-8111-111111111111",
      membershipId: "22222222-2222-4222-8222-222222222222",
      userId: "33333333-3333-4333-8333-333333333333",
    }),
    verifyMutationOrigin: async () => true,
  });
  t.after(() => server.close());
  server.post("/_test/json", request => {
    handlerCalls++;
    return { body: request.body, raw: request.rawJsonBody };
  });
  server.post("/_test/internal-error", () => {
    throw new SyntaxError("Synthetic internal parsing failure");
  });

  await t.test("malformed declared JSON returns a safe client error before business work", async () => {
    for (const payload of ["", "{", '{"value":"synthetic private input",}']) {
      const response = await server.inject({
        method: "POST", url: "/_test/json", headers: { "content-type": "application/json" }, payload,
      });
      assert.equal(response.statusCode, 400, response.body);
      const problem = response.json();
      assert.equal(problem.code, "INVALID_REQUEST");
      assert.equal(problem.status, 400);
      assert.ok(problem.requestId);
      assert.ok(!response.body.includes("synthetic private input"));
      assert.ok(!response.body.includes("SyntaxError"));
    }
    assert.equal(handlerCalls, 0);
    assert.equal(databaseCalls, 0);
  });

  await t.test("valid JSON retains exact raw bytes for signed callbacks", async () => {
    const payload = ' \n { "value": "Synthetic Ž", "items": [1, 2] } \n';
    const response = await server.inject({
      method: "POST", url: "/_test/json", headers: { "content-type": "application/json" }, payload,
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { body: JSON.parse(payload), raw: payload });
    assert.equal(databaseCalls, 0);
  });

  await t.test("a handler's own syntax failure remains an internal error", async () => {
    const response = await server.inject({
      method: "POST", url: "/_test/internal-error", headers: { "content-type": "application/json" }, payload: "{}",
    });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().code, "INTERNAL_ERROR");
    assert.ok(!response.body.includes("Synthetic internal parsing failure"));
  });
});
