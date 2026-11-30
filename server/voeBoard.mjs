import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { getRemoteIp, resolveCurrentUser, sendCurrentUserError } from "./currentUser.mjs"
import { isMasterUser } from "./masterPermissions.mjs"
import { MAX_QNA_REQUEST_BYTES } from "../src/features/voe/limits.mjs"

const helper = fileURLToPath(new URL("../scripts/voe_board.py", import.meta.url))
const errors = {
  VALIDATION_FAILED: [400, "Check the title, category, body and status."],
  QNA_NOT_FOUND: [404, "The post or reply was not found."],
  QNA_FORBIDDEN: [403, "You do not have permission to change this content."],
  BODY_TOO_LARGE: [413, "The text and images are too large. Reduce the image size."],
  DB_FAILED: [503, "Unable to connect to the VOE DB. Check the DB settings and that both VOE tables exist."],
}
function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
  res.end(JSON.stringify(payload))
}

export function runVoeHelper(payload, { execute = execFile } = {}) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(Object.assign(new Error("VOE DB 요청 실패"), { code: "DB_FAILED" }))
    const child = execute("python3", ["-B", helper], { timeout: 30_000, maxBuffer: 72 * 1024 * 1024, env: process.env }, (error, stdout) => {
      if (error) return fail()
      let result
      try { result = JSON.parse(stdout) } catch { return fail() }
      if (!result.ok) return reject(Object.assign(new Error("VOE 요청 실패"), { code: Object.hasOwn(errors, result.code) ? result.code : "DB_FAILED" }))
      resolve(result)
    })
    child.stdin.on("error", fail)
    child.stdin.end(JSON.stringify(payload))
  })
}

async function readBody(req) {
  if (String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase() !== "application/json") throw new TypeError()
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += Buffer.byteLength(chunk)
    if (size > MAX_QNA_REQUEST_BYTES) {
      req.resume()
      throw Object.assign(new Error(), { code: "BODY_TOO_LARGE" })
    }
    chunks.push(Buffer.from(chunk))
  }
  let result
  try { result = JSON.parse(Buffer.concat(chunks).toString("utf8")) } catch { throw new TypeError() }
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new TypeError()
  return result
}

export function createVoeHandler({ run = runVoeHelper, resolveUser = resolveCurrentUser } = {}) {
  return async (req, res, url) => {
    try {
      // SSO가 없으므로 기존 IP 등록 knox_id로 사용자를 식별하고, 작성자 이름도 knox_id로 표시한다.
      const userId = (await resolveUser(getRemoteIp(req))).knoxId
      const actor = { userId, displayName: userId, role: isMasterUser(userId) ? "master" : "general" }
      if (url.pathname === "/api/voe/identity" && req.method === "GET") return json(res, 200, { user: { userId, name: actor.displayName }, role: actor.role })
      const route = /^\/api\/voe(?:\/(notifications|questions)(?:\/([1-9][0-9]*)(?:\/(messages)(?:\/([1-9][0-9]*))?)?)?)?$/.exec(url.pathname)
      if (!route) return json(res, 404, { error: { message: "The VOE request path was not found." } })
      const [, resource, qid, messages, mid] = route
      const questionId = qid ? Number(qid) : undefined
      const messageId = mid ? Number(mid) : undefined
      if ((qid && !Number.isSafeInteger(questionId)) || (mid && !Number.isSafeInteger(messageId)) || (resource === "notifications" && qid)) throw new TypeError()
      let action
      if (req.method === "GET" && !resource) action = "list"
      if (req.method === "GET" && qid && !messages) action = "detail"
      if (req.method === "POST" && resource === "questions" && !qid) action = "create"
      if (req.method === "POST" && messages && !mid) action = "reply"
      if (req.method === "PATCH" && qid && !messages) action = "update"
      if (req.method === "PATCH" && mid) action = "message"
      if (req.method === "PATCH" && resource === "notifications" && !qid) action = "notifications"
      if (!action) return json(res, 405, { error: { message: "This request is not supported." } })
      const input = req.method === "GET" ? undefined : await readBody(req)
      // 사용자 식별과 권한은 서버 조회 결과만 사용합니다. 요청 본문의 actor는 사용하지 않습니다.
      const result = await run({ action, actor, questionId, messageId, input })
      json(res, req.method === "POST" ? 201 : 200, result)
    } catch (error) {
      if (sendCurrentUserError(res, error)) return
      const code = error instanceof TypeError ? "VALIDATION_FAILED" : Object.hasOwn(errors, error.code) ? error.code : "DB_FAILED"
      const [status, message] = errors[code]
      return json(res, status, { error: { code, message } })
    }
  }
}
export const handleVoeRequest = createVoeHandler()
