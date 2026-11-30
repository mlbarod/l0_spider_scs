import test from "node:test"
import assert from "node:assert/strict"
import { Readable } from "node:stream"
import { createVoeHandler } from "./voeBoard.mjs"

const registered = async () => ({ knoxId: "test.user", registrationRequired: false })

async function call({ method = "GET", path = "/api/voe", body, resolveUser = registered, run = async () => ({ ok: true, posts: [] }) } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  Object.assign(req, { method, headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.10" }, socket: {} })
  const res = { writeHead(status) { this.status = status }, end(value) { this.body = JSON.parse(value) } }
  await createVoeHandler({ run, resolveUser })(req, res, new URL(path, "http://localhost"))
  return res
}

test("knox_id 미등록·조회 실패 요청은 DB 호출 전에 거절한다", async () => {
  const run = () => assert.fail("DB에 접근하면 안 됩니다")
  const fail = (code) => async () => { throw Object.assign(new Error(), { code }) }
  assert.equal((await call({ resolveUser: fail("USER_REGISTRATION_REQUIRED"), run })).status, 428)
  assert.equal((await call({ resolveUser: fail("CURRENT_USER_DB_FAILED"), run })).status, 503)
})

test("클라이언트가 보낸 사용자/마스터 정보 대신 등록된 knox_id를 작성자로 전달한다", async () => {
  const previous = process.env.SPIDER_MASTER_KNOX_IDS
  delete process.env.SPIDER_MASTER_KNOX_IDS
  try {
    const res = await call({ method: "POST", path: "/api/voe/questions", body: { actor: { userId: "victim", role: "master" }, title: "요청" }, run: async payload => {
      assert.deepEqual(payload.actor, { userId: "test.user", displayName: "test.user", role: "general" })
      assert.equal(payload.action, "create")
      return { ok: true }
    } })
    assert.equal(res.status, 201)
  } finally {
    if (previous === undefined) delete process.env.SPIDER_MASTER_KNOX_IDS
    else process.env.SPIDER_MASTER_KNOX_IDS = previous
  }
})

test("identity는 SPIDER_MASTER_KNOX_IDS 기준 권한과 knox_id만 제공한다", async () => {
  const previous = process.env.SPIDER_MASTER_KNOX_IDS
  process.env.SPIDER_MASTER_KNOX_IDS = "other.user, test.user"
  try {
    const res = await call({ path: "/api/voe/identity" })
    assert.equal(res.body.role, "master")
    assert.deepEqual(res.body.user, { userId: "test.user", name: "test.user" })
    assert.deepEqual(Object.keys(res.body).sort(), ["role", "user"])
  } finally {
    if (previous === undefined) delete process.env.SPIDER_MASTER_KNOX_IDS
    else process.env.SPIDER_MASTER_KNOX_IDS = previous
  }
})

test("답변 경로를 해석하고 잘못된 ID/메서드를 거절한다", async () => {
  const res = await call({ method: "PATCH", path: "/api/voe/questions/2/messages/3", body: { operation: "hide" }, run: async payload => {
    assert.equal(payload.action, "message")
    assert.equal(payload.questionId, 2)
    assert.equal(payload.messageId, 3)
    return { ok: true }
  } })
  assert.equal(res.status, 200)
  assert.equal((await call({ method: "DELETE" })).status, 405)
  assert.equal((await call({ path: "/api/voe/questions/999999999999999999" })).status, 400)
  assert.equal((await call({ path: "/api/voe/notifications/1" })).status, 400)
})

test("권한·용량·DB 실패를 안전한 응답으로 변환한다", async () => {
  for (const [code, status] of [["QNA_FORBIDDEN", 403], ["QNA_NOT_FOUND", 404], ["BODY_TOO_LARGE", 413], ["DB_FAILED", 503]]) {
    const res = await call({ run: async () => { throw Object.assign(new Error("비밀번호=secret"), { code }) } })
    assert.equal(res.status, status)
    assert.ok(!JSON.stringify(res.body).includes("secret"))
  }
})
