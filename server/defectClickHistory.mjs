import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"

import { getRemoteIp, resolveCurrentUser, sendCurrentUserError } from "./currentUser.mjs"

// Defect SPIDER 클릭이력(clicked_history_defect). l0_spider server/defect-spider/clickHistory.mjs와 같은 방식이다.
const helperPath = fileURLToPath(new URL("../scripts/defect_click_history.py", import.meta.url))
const SAVE_ERROR = "Unable to save Defect click history."
const invalid = () => Object.assign(new Error("Check the click-history request values."), { status: 400 })
const storageError = () => new Error(SAVE_ERROR)
// all-line-chambers = 관리스탭(Management Step), post-depo-pc = DEPO후 PC(Post-DEPO Step), cluster-pc = 몰림PC
const APPS = new Set(["all-line-chambers", "post-depo-pc", "cluster-pc"])
// line_id 뒤에 붙이는 App 구분 텍스트
const LINE_SUFFIX = { "post-depo-pc": "(DEPO)", "cluster-pc": "(CL)" }

function field(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw invalid()
  return value.trim()
}

export function buildDefectClickHistory(body, knoxId) {
  if (!body || !APPS.has(body.app)) throw invalid()
  const prcGroup = field(body.prcGroup)
  return {
    lineName: `${field(body.line)}${LINE_SUFFIX[body.app] || ""}`,
    prcGroup: prcGroup.toUpperCase() === "ALL" ? "all" : [...prcGroup].slice(0, 20).join(""),
    knoxId,
  }
}

export function runDefectClickHistory(payload, { execute = execFile } = {}) {
  return new Promise((resolve, reject) => {
    const child = execute("python3", ["-B", helperPath], { timeout: 10_000, maxBuffer: 64 * 1024 }, (error, stdout) => {
      if (error) return reject(storageError())
      try {
        const result = JSON.parse(stdout)
        if (result?.ok !== true || Number(result.affectedRows) < 1 || !Number.isFinite(Number(result.affectedRows))) throw storageError()
        resolve({ ok: true, affectedRows: Number(result.affectedRows) })
      } catch { reject(storageError()) }
    })
    child.stdin.on("error", () => reject(storageError()))
    child.stdin.end(JSON.stringify(payload))
  })
}

async function requestCurrentUser(req) {
  return resolveCurrentUser(getRemoteIp(req))
}

export function createDefectClickHistoryService({ run = runDefectClickHistory, currentUser = requestCurrentUser } = {}) {
  return async (req) => {
    if (req.method !== "POST") throw Object.assign(new Error("Method not allowed"), { status: 405 })
    const user = await currentUser(req)
    if (String(req.headers?.["content-type"] || "").split(";")[0].trim() !== "application/json") throw invalid()
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += Buffer.byteLength(chunk)
      if (size > 8192) throw invalid()
      chunks.push(Buffer.from(chunk))
    }
    let body
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")) } catch { throw invalid() }
    const result = await run(buildDefectClickHistory(body, user.knoxId))
    if (result?.ok !== true || !Number.isFinite(Number(result.affectedRows)) || Number(result.affectedRows) < 1) throw storageError()
    return { ok: true, affectedRows: Number(result.affectedRows) }
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(JSON.stringify(payload))
}

export function createDefectClickHistoryHandler({ service = createDefectClickHistoryService() } = {}) {
  return async function handleDefectClickHistoryRequest(req, res) {
    try {
      sendJson(res, 200, await service(req))
    } catch (error) {
      if (sendCurrentUserError(res, error)) return
      sendJson(res, error.status || 500, { ok: false, error: error.status ? error.message : SAVE_ERROR })
    }
  }
}

export const handleDefectClickHistoryRequest = createDefectClickHistoryHandler()
