import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough, Readable } from "node:stream"
import { buildDefectClickHistory, createDefectClickHistoryHandler, createDefectClickHistoryService, runDefectClickHistory } from "./defectClickHistory.mjs"

const input = (prcGroup = "ETCH") => ({ app: "all-line-chambers", line: "TEST", prcGroup, knoxId: "forged" })
const user = async () => ({ knoxId: "synthetic.user" })
function request(body = input(), overrides = {}) {
  return Object.assign(Readable.from([typeof body === "string" ? body : JSON.stringify(body)]), {
    method: "POST", url: "/api/defect-spider/click-history", headers: { "content-type": "application/json" }, ...overrides,
  })
}

test("관리스탭은 Line 그대로, DEPO후 PC는 (DEPO), 몰림PC는 (CL)을 붙이고 PRC Group은 ALL→all, 20자로 자른다", () => {
  const suffix = { "all-line-chambers": "", "post-depo-pc": "(DEPO)", "cluster-pc": "(CL)" }
  for (const app of Object.keys(suffix)) {
    for (const [value, expected] of [["ALL", "all"], ["all", "all"], ["ETCH", "ETCH"], ["가".repeat(21), "가".repeat(20)], ["A".repeat(19) + "😀Z", "A".repeat(19) + "😀"]]) {
      assert.deepEqual(buildDefectClickHistory({ ...input(value), app }, "verified"), { lineName: `TEST${suffix[app]}`, prcGroup: expected, knoxId: "verified" })
    }
  }
  for (const body of [null, {}, { ...input(), app: "p3d-main" }, { ...input(), line: "" }, input(""), input(["ETCH"]), input("bad\nvalue")]) {
    assert.throws(() => buildDefectClickHistory(body, "verified"), { status: 400 })
  }
})

test("POST만 허용하고 요청의 위조 ID 대신 서버 사용자로 저장한다", async () => {
  const records = []
  const service = createDefectClickHistoryService({ currentUser: user, run: async (record) => { records.push(record); return { ok: true, affectedRows: 1 } } })
  await assert.rejects(service(request(input(), { method: "GET" })), { status: 405 })
  for (const req of [request("{"), request(" ".repeat(8193)), request(input(), { headers: { "content-type": "text/plain" } }), request({ ...input(), app: "unknown" })]) {
    await assert.rejects(service(req), { status: 400 })
  }
  assert.equal(records.length, 0)
  assert.deepEqual(await service(request(input("Z".repeat(30)))), { ok: true, affectedRows: 1 })
  assert.deepEqual(records, [{ lineName: "TEST", prcGroup: "Z".repeat(20), knoxId: "synthetic.user" }])
  await service(request({ ...input("ALL"), app: "post-depo-pc", line: " L1 " }))
  assert.deepEqual(records.at(-1), { lineName: "L1(DEPO)", prcGroup: "all", knoxId: "synthetic.user" })
})

test("handler는 사용자 미등록·저장 실패·0행 반영을 실패로 응답하고 DB 오류를 노출하지 않는다", async () => {
  async function call(run, currentUser = user) {
    const handler = createDefectClickHistoryHandler({ service: createDefectClickHistoryService({ run, currentUser }) })
    const response = {}
    await handler(request(), { writeHead(status) { response.status = status }, end(body) { response.body = JSON.parse(body) } })
    return response
  }
  assert.equal((await call(async () => ({ ok: true, affectedRows: 1 }))).status, 200)
  const unregistered = async () => { throw Object.assign(new Error("x"), { code: "USER_REGISTRATION_REQUIRED" }) }
  assert.notEqual((await call(() => assert.fail("must not write"), unregistered)).status, 200)
  for (const run of [async () => ({ ok: true, affectedRows: 0 }), async () => ({ ok: true }), async () => { throw new Error("private DB details") }]) {
    const result = await call(run)
    assert.equal(result.status, 500)
    assert.doesNotMatch(JSON.stringify(result), /private DB details/)
  }
})

test("Python bridge는 파라미터를 stdin으로 전달하고 비정상 결과를 실패로 처리한다", async () => {
  const payload = { lineName: "TEST", prcGroup: "O'HARE", knoxId: "synthetic.user" }
  let received = ""
  const execute = (binary, args, options, callback) => {
    assert.equal(binary, "python3")
    assert.ok(args[1].endsWith("/scripts/defect_click_history.py"))
    const stdin = new PassThrough()
    stdin.on("data", (chunk) => { received += chunk })
    stdin.on("finish", () => callback(null, JSON.stringify({ ok: true, affectedRows: 1 })))
    return { stdin }
  }
  assert.deepEqual(await runDefectClickHistory(payload, { execute }), { ok: true, affectedRows: 1 })
  assert.deepEqual(JSON.parse(received), payload)
  for (const stdout of ["traceback secret", '{"ok":false,"error":"secret"}', '{"ok":true,"affectedRows":0}']) {
    await assert.rejects(runDefectClickHistory(payload, { execute: (_binary, _args, _options, callback) => {
      const stdin = new PassThrough()
      stdin.on("finish", () => callback(null, stdout))
      return { stdin }
    } }), (error) => !error.message.includes("secret"))
  }
})
