import { readdir, realpath, stat } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { asyncBufferFromFile, parquetReadObjects } from "hyparquet"
import { compressors } from "hyparquet-compressors"

import { getLruEntry, setLruEntry } from "./boundedCache.mjs"
import { getRemoteIp, resolveCurrentUser, sendCurrentUserError } from "./currentUser.mjs"
import { FEEDBACK_SAVE_ERROR, runClusterPcFeedback } from "./defectClusterPcFeedback.mjs"
import { splitEqpid } from "../src/features/fdc-trend/utils/defectClusterPc.mjs"

// 몰림성 PC 이상감지: l0_spider의 일일 배치(scripts/defect_cluster_pc.py) 결과를 읽어 필터 목록과 wafer 좌표를 돌려준다.
// l0_spider의 /appdata/hadoop/code/eads 경로를 이 서비스에서는 /appdata/abnormal_trend/pic/defect로 쓴다.
export const DEFECT_CLUSTER_PC_ROOT = "/appdata/abnormal_trend/pic/defect"
export const DEFECT_CLUSTER_PC_CONFIG = Object.freeze({
  listRoot: `${DEFECT_CLUSTER_PC_ROOT}/fail_list_all_scs`,
  rawRoots: Object.freeze([DEFECT_CLUSTER_PC_ROOT]),
})
// 결과 파일의 path 컬럼에는 l0_spider 경로가 들어 있다. 앞부분만 이 서비스 경로로 바꿔 읽는다.
const L0_SPIDER_ROOT = "/appdata/hadoop/code/eads"
export function sourcePath(value) {
  const path = text(value)
  return path === L0_SPIDER_ROOT || path.startsWith(`${L0_SPIDER_ROOT}/`) ? `${DEFECT_CLUSTER_PC_ROOT}${path.slice(L0_SPIDER_ROOT.length)}` : path
}
const LIST_FILE = "fail_list_bias_pc.parquet"
const FILTER_KEYS = ["line", "sdwt", "prcGroup"]
export const NO_VALUE = "(None)"
export const MAX_WAFERS = 400
const READ_CONCURRENCY = 8
const requestError = (message, status = 400) => Object.assign(new Error(message), { status })
const text = (value) => String(value ?? "").trim()

// 파일 버전(mtime, size)이 같으면 다시 읽지 않는다. 읽는 중인 파일을 다른 요청이 찾으면 같은 읽기 결과를 기다린다.
function createParquetReader(read, maxEntries = 32) {
  const cache = new Map()
  return async (path) => {
    const info = await stat(path)
    const key = `${path}|${info.mtimeMs}|${info.size}`
    const cached = getLruEntry(cache, key)
    if (cached) return cached
    const pending = setLruEntry(cache, key, read(path), maxEntries)
    try { return await pending }
    catch (error) { if (cache.get(key) === pending) cache.delete(key); throw error }
  }
}

// 최신 결과 1개 + 과거 7일 이력 폴더를 함께 쓰므로 8개까지 기억한다.
const readList = createParquetReader(async (path) => parquetReadObjects({ file: await asyncBufferFromFile(path), compressors }), 8)
// 좌표 파일은 좌표 3개 컬럼과 카드 표시·묶음용 5개 컬럼만 읽는다(전체 컬럼을 풀지 않아 빠르다). 없는 컬럼은 빈 값이 된다.
export const readPoints = createParquetReader(async (path) => parquetReadObjects({ file: await asyncBufferFromFile(path), compressors, columns: ["lot_wf", "coorx", "coory", "tkout_time", "root_lot_id", "lot_id", "unit_id", "stepid"] }))
// 과거 이력의 설비 진행일·중복 판단에는 진행시간만 필요하므로 좌표 컬럼을 풀지 않는다.
// wafer(lot_wf)마다 가장 늦은 진행시간 1행으로 줄여 기억한다(작아서 많은 파일을 기억할 수 있다).
export function latestTkoutRows(rows) {
  const latest = new Map()
  for (const row of rows) {
    const lotWf = text(row.lot_wf), time = formatTkout(row.tkout_time)
    if (!latest.has(lotWf) || time > latest.get(lotWf)) latest.set(lotWf, time)
  }
  return [...latest].map(([lotWf, time]) => ({ lot_wf: lotWf, tkout_time: time }))
}
const readTimes = createParquetReader(async (path) => latestTkoutRows(await parquetReadObjects({ file: await asyncBufferFromFile(path), compressors, columns: ["lot_wf", "tkout_time"] })), 1024)

// 좌표 파일 행을 lot_wf별로 한 번만 나눠 둔다(wafer마다 파일 전체를 다시 훑지 않는다). 같은 파일 버전이면 reader가 같은 배열을 돌려준다.
const rowsByLotWf = new WeakMap()
function lotWfRows(source, lotWf) {
  let index = rowsByLotWf.get(source)
  if (!index) {
    index = new Map()
    for (const row of source) {
      const key = text(row.lot_wf)
      if (!index.has(key)) index.set(key, [])
      index.get(key).push(row)
    }
    rowsByLotWf.set(source, index)
  }
  return index.get(lotWf) || []
}

// 실제 경로(symlink 해석 후)가 허용 폴더 안일 때만 그 경로를 돌려준다.
export async function confinedPath(path, roots) {
  const canonical = await realpath(path)
  for (const root of roots) {
    let base
    try { base = await realpath(root) }
    catch (error) { if (error.code === "ENOENT") continue; throw error }
    const rel = relative(base, canonical)
    if (rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))) return canonical
  }
  throw Object.assign(new Error("DEFECT_PATH_DENIED"), { code: "DEFECT_PATH_DENIED" })
}

export const metSeqNumber = (value) => text(value).replace(/_RANDOM_PC$/i, "")

// 결과의 sdwt, prc_group은 "A,B"처럼 여러 값일 수 있다. 값 목록으로 나누고, 비었으면 NO_VALUE 하나로 둔다.
export const splitValues = (value) => {
  const values = [...new Set(text(value).split(",").map((item) => item.trim()).filter(Boolean))]
  return values.length ? values : [NO_VALUE]
}

// 배치 결과 폴더는 "{YYYY-MM-DD HH:MM}" 이름이다. 결과 파일이 있는 가장 최근 폴더를 쓴다.
export async function latestClusterSnapshot(root) {
  const entries = await readdir(root, { withFileTypes: true })
  const names = entries.filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}/.test(entry.name)).map((entry) => entry.name).sort().reverse()
  for (const name of names) {
    const candidate = join(root, name, LIST_FILE)
    try {
      if ((await stat(candidate)).isFile()) return { snapshot: name, listPath: await confinedPath(candidate, [root]) }
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  return null
}

// 과거 이상 이력: 오늘(서버 날짜) 이전 HISTORY_DAYS일(어제까지) 결과 폴더를 쓴다. 최신 결과 폴더는 빼고,
// 결과 파일이 없는 폴더는 이력이 없는 것으로 본다(예: 11-20 기준 11-13 ~ 11-19 폴더).
export const HISTORY_DAYS = 7
const localDate = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((value) => String(value).padStart(2, "0")).join("-")
export async function historySnapshots(root, latest, now = new Date()) {
  const end = localDate(now)
  const start = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - HISTORY_DAYS))
  const entries = await readdir(root, { withFileTypes: true })
  const names = entries.filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}/.test(entry.name)).map((entry) => entry.name).sort()
  const found = []
  for (const name of names) {
    const day = name.slice(0, 10)
    if (name === latest || day < start || day >= end) continue
    const candidate = join(root, name, LIST_FILE)
    try {
      if ((await stat(candidate)).isFile()) found.push({ snapshot: name, listPath: await confinedPath(candidate, [root]) })
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  return found
}

// eqpid는 "A_1,A_2"처럼 여러 값일 수 있다. 값이 하나라도 겹치면 같은 챔버 이력으로 센다.
const eqpidParts = (value) => text(value).split(",").map((item) => item.trim()).filter(Boolean)
export const sameChamber = (a, b) => { const parts = eqpidParts(b); return eqpidParts(a).some((part) => parts.includes(part)) }

// 일일 배치가 2일치씩 적재해 같은 감지가 여러 결과 폴더(최신 결과 포함)에 다시 나온다.
// line + lot_wf + 설비 진행시간(tkoutTime)이 같으면 같은 감지로 보고 한 번만 센다.
// historyRows는 최근 결과부터 정렬되어 있어 가장 최근 결과 행을 남긴다. currentRows(최신 결과)에 있는 감지는 이력에서 뺀다.
// 설비 진행시간을 읽지 못한 행은 같은 감지인지 알 수 없어 그대로 둔다.
const detectionKey = (row) => row.tkoutTime ? `${row.line}\u0000${row.lotWf}\u0000${row.tkoutTime}` : ""
export function uniqueHistoryRows(historyRows, currentRows) {
  const seen = new Set(currentRows.map(detectionKey).filter(Boolean))
  return historyRows.filter((row) => {
    const key = detectionKey(row)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// 화면에 나온 챔버(eqpid)마다 같은 line의 과거 이력 wafer 수. eqpid가 빈 wafer는 세지 않는다.
export function historyCounts(historyRows, wafers) {
  const counts = {}
  for (const wafer of wafers) {
    const key = text(wafer.eqpid)
    if (!key || Object.hasOwn(counts, key)) continue
    counts[key] = historyRows.filter((row) => row.line === wafer.line && sameChamber(row.eqpid, key)).length
  }
  return counts
}

// 필터 아래 PRC_Group별 Daily 격자: days = 이력 기간 날짜(오래된 날부터, historySnapshots와 같은 기간),
// rows = 이상 wafer마다 [days 위치, eqpid(챔버), PRC_Group("ETCH,CVD"처럼 화면 PRC 묶음 이름)]. eqpid가 빈 wafer는 넣지 않는다.
// 날짜는 wafer의 설비 진행일(tkoutTime)이다. 진행시간을 읽지 못한 wafer는 결과 폴더 날짜를 쓴다.
// 진행일이 기간 밖인 wafer도 days 위치 -1로 넣는다(그 챔버를 0건으로라도 화면 목록에 보여주기 위해).
const dailyDay = (row) => (text(row.tkoutTime) || text(row.snapshot)).slice(0, 10)
const dailyPrc = (row) => (row.prcGroup || []).join(",") || NO_VALUE
export function historyDaily(rows, now = new Date()) {
  const days = Array.from({ length: HISTORY_DAYS }, (_, index) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - HISTORY_DAYS + index)))
  return {
    days,
    rows: rows.filter((row) => text(row.eqpid)).map((row) => [days.indexOf(dailyDay(row)), text(row.eqpid), dailyPrc(row)]),
  }
}

// Daily 격자 칸 1개(day, prc, eqp)에 센 행. eqp가 비면 PRC 줄 칸이다. 칸 키는 화면 격자(dailyHistoryGroups)와 같다.
export function dailyCellRows(rows, { day, prc, eqp = "" }) {
  return rows.filter((row) => text(row.eqpid) && dailyDay(row) === day && dailyPrc(row) === prc && (!eqp || splitEqpid(row.eqpid).eqp === eqp))
}

// 배치 결과의 clusters 컬럼(JSON 문자열)을 화면 표시용으로 검증한다. 컬럼이 없거나(이전 결과) 깨졌으면 빈 배열.
// 단위: mm, 각도 °. zone = "sector"(방향 비교: deg, width) | "ring"(링 비교: zoneR)
export function parseClusters(value) {
  let list
  try { list = JSON.parse(text(value) || "[]") } catch { return [] }
  if (!Array.isArray(list)) return []
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null)
  return list.slice(0, 20).flatMap((item) => {
    const r = num(item?.r), x = num(item?.x), y = num(item?.y)
    if (r == null || x == null || y == null || r <= 0) return []
    const base = { r, x, y, k: num(item.k) ?? 0, zoneRatio: num(item.zone_ratio) ?? 0, hit: item.hit === true }
    if (item.zone === "ring" && num(item.zone_r) > 0) return [{ ...base, zone: "ring", zoneR: item.zone_r }]
    if (item.zone === "sector" && num(item.deg) != null && num(item.width) > 0) return [{ ...base, zone: "sector", deg: item.deg, width: item.width }]
    return [{ ...base, zone: "" }]
  })
}

// 같은 결과 파일 버전(readList가 같은 배열을 돌려준다)이면 다시 해석하지 않는다.
const parsedLists = new WeakMap()
function parsedRows(rows) {
  if (!rows || typeof rows !== "object") return clusterRows(rows)
  if (!parsedLists.has(rows)) parsedLists.set(rows, clusterRows(rows))
  return parsedLists.get(rows)
}

export function clusterRows(rows) {
  return rows.map((row) => ({
    line: text(row.line), device: text(row.device), mainSeq: text(row.main_seq), metSeq: metSeqNumber(row.met_seq),
    eqpid: text(row.eqpid), sdwt: splitValues(row.sdwt), prcGroup: splitValues(row.prc_group),
    lotWf: text(row.lot_wf), path: sourcePath(row.path), clusters: parseClusters(row.clusters), clustersRaw: text(row.clusters),
  })).filter((row) => row.line && row.lotWf && row.path)
}

// sdwt, prcGroup은 값 목록 중 하나가 선택값과 같으면 포함한다.
export function selectRows(rows, filters) {
  return rows.filter((row) => FILTER_KEYS.every((key) => {
    const value = filters[key]
    if (!value || value === "ALL") return true
    return Array.isArray(row[key]) ? row[key].includes(value) : row[key] === value
  }))
}

// 화면의 PRC_Group 카드(NO_VALUE는 맨 뒤) → EQPID 순서로 둔다. 페이지를 나눠도 같은 묶음이 한 페이지에 모이게 한다.
export function sortForPages(rows) {
  const compare = (a, b) => a.localeCompare(b, undefined, { numeric: true })
  const prc = (row) => row.prcGroup.join(",")
  const rank = (row) => (prc(row) === NO_VALUE ? 1 : 0)
  return [...rows].sort((a, b) => rank(a) - rank(b) || compare(prc(a), prc(b)) || compare(a.eqpid, b.eqpid))
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index])
    }
  }))
  return results
}

// 좌표는 0.1mm 정수로 줄여 [x0, y0, x1, y1, ...] 배열로 보낸다(응답 크기와 화면 그리기 시간을 줄인다).
export function packPoints(rows, lotWf) {
  const xy = []
  for (const row of rows) {
    if (text(row.lot_wf) !== lotWf) continue
    const x = Number(row.coorx), y = Number(row.coory)
    if (row.coorx == null || row.coory == null || !Number.isFinite(x) || !Number.isFinite(y)) continue
    xy.push(Math.round(x / 100), Math.round(y / 100))
  }
  return xy
}

// tkout_time -> "YYYY-MM-DD HH:MM:SS". 시간대 없는 시각은 원문 시각 그대로 쓴다(Date는 UTC 기준으로 읽는다).
export function formatTkout(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 19).replace("T", " ") : ""
  if (typeof value === "number" || typeof value === "bigint") return formatTkout(new Date(Number(value)))
  const match = text(value).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?/)
  return match ? `${match[1]} ${match[2]}${match[3] || ":00"}` : ""
}

// 카드 상단 정보: wafer 행 중 가장 늦은 tkout_time, 처음 나온 root_lot_id·lot_id·unit_id·stepid 값.
// slot은 원본에 값이 없어 lot_wf의 마지막 "_" 뒤 값을 쓴다("ABC1234.1_05" -> "05", "_"가 없으면 빈 값).
// unitId는 화면에서 챔버 아래 묶음에 쓴다(null이면 빈 값, 묶지 않는다).
export function waferInfo(rows, lotWf) {
  const info = { tkoutTime: "", rootLotId: "", lotId: "", unitId: "", stepId: "", slot: lotWf.includes("_") ? lotWf.slice(lotWf.lastIndexOf("_") + 1) : "" }
  for (const row of rows) {
    if (text(row.lot_wf) !== lotWf) continue
    const time = formatTkout(row.tkout_time)
    if (time > info.tkoutTime) info.tkoutTime = time
    info.rootLotId ||= text(row.root_lot_id)
    info.lotId ||= text(row.lot_id)
    info.unitId ||= text(row.unit_id)
    info.stepId ||= text(row.stepid)
  }
  return info
}

// 판정 피드백: 화면은 wafer 식별값과 판정만 보낸다. clusters는 서버가 최신 결과 파일에서 꺼낸다.
// 값 길이 상한은 DB 컬럼 길이와 같다(scripts/defect_cluster_pc_feedback.sql).
export const FEEDBACK_VERDICTS = { correct: "Y", wrong: "N" }
const FEEDBACK_FIELDS = { snapshot: 16, line: 32, device: 64, mainSeq: 64, metSeq: 64, lotWf: 64 }
const INVALID_FEEDBACK = "Check the verdict request values."
const FEEDBACK_DELETE_ERROR = "Unable to cancel the clustered PC verdict."
const RESULT_CHANGED = "Clustered PC results were updated. Refresh the list."
const RESULT_NOT_FOUND = "Clustered PC result folder was not found."

async function readJsonBody(req, limit = 4096) {
  if (String(req.headers?.["content-type"] || "").split(";")[0].trim() !== "application/json") throw requestError(INVALID_FEEDBACK)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk)
    if (size > limit) throw requestError(INVALID_FEEDBACK)
    chunks.push(Buffer.from(chunk))
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) } catch { throw requestError(INVALID_FEEDBACK) }
}

export function feedbackKey(body) {
  if (!body || typeof body !== "object" || !Object.hasOwn(FEEDBACK_VERDICTS, body.verdict)) throw requestError(INVALID_FEEDBACK)
  const key = {}
  for (const [field, max] of Object.entries(FEEDBACK_FIELDS)) {
    const value = body[field]
    if (typeof value !== "string" || !value.trim() || value.length > max) throw requestError(INVALID_FEEDBACK)
    key[field] = value.trim()
  }
  return { ...key, verdict: FEEDBACK_VERDICTS[body.verdict] }
}

async function requestCurrentUser(req) {
  return resolveCurrentUser(getRemoteIp(req))
}

export function createClusterPcService({ readList: readListFile = readList, readSource = readPoints, readTimeSource = readSource === readPoints ? readTimes : readSource, saveFeedback = runClusterPcFeedback, currentUser = requestCurrentUser, now = () => new Date() } = {}) {
  async function load(config) {
    const root = config.listRoot
    let latest
    try { latest = await latestClusterSnapshot(root) }
    catch (error) { if (error.code === "ENOENT") return { configured: false }; throw error }
    if (!latest) return { configured: true, snapshot: "", rows: [] }
    return { configured: true, snapshot: latest.snapshot, rows: parsedRows(await readListFile(latest.listPath)) }
  }

  // 과거 이력 행(각 행에 결과 폴더 이름 snapshot을 붙인다). 읽지 못한 이력 파일은 건너뛰어 최신 결과 화면은 그대로 보여준다.
  async function loadHistory(config, latest) {
    const rows = []
    for (const item of await historySnapshots(config.listRoot, latest, now())) {
      try { rows.push(...parsedRows(await readListFile(item.listPath)).map((row) => ({ ...row, snapshot: item.snapshot }))) }
      catch (error) { console.error(`[defect-cluster-pc] history skipped: ${item.snapshot}`, error.message) }
    }
    return rows
  }

  // 행들이 가리키는 좌표 파일을 파일마다 한 번만 읽는다(wafer 수가 아니라 파일 수만큼 읽는다). path -> { source } | { error }
  async function readFiles(rows, roots, read) {
    const paths = [...new Set(rows.map((row) => row.path))]
    const loaded = await mapLimit(paths, READ_CONCURRENCY, async (path) => {
      try {
        if (!path.endsWith(".parquet")) throw requestError("Not a parquet file.")
        return { source: await read(await confinedPath(path, roots)) }
      } catch (error) { return { error } }
    })
    return new Map(paths.map((path, index) => [path, loaded[index]]))
  }

  // 행마다 설비 진행시간(원본 좌표 파일의 tkout_time)을 붙인다. known(행 -> 이미 읽은 값)에 있으면 다시 읽지 않는다. 못 읽으면 빈 값.
  async function withTkout(rows, roots, known = new Map()) {
    const files = await readFiles(rows.filter((row) => !known.has(row)), roots, readTimeSource)
    return rows.map((row) => {
      if (known.has(row)) return { ...row, tkoutTime: known.get(row) }
      const { source } = files.get(row.path)
      return { ...row, tkoutTime: source ? waferInfo(lotWfRows(source, row.lotWf), row.lotWf).tkoutTime : "" }
    })
  }

  // related(행)에 해당하는 과거 이력을 최근 결과부터 정렬하고, 같은 감지(lot_wf + 설비 진행시간)를 한 번만 남긴다.
  // historyRows: 미리 읽기 시작한 과거 이력 행(없으면 여기서 읽는다)
  // allTimes: 일자별 격자처럼 모든 이력 행의 설비 진행시간이 필요하면 true(중복이 아닌 행도 원본 파일에서 읽는다)
  async function relatedHistory(config, data, related, known, historyRows = loadHistory(config, data.snapshot), allTimes = false) {
    const compare = (a, b) => a.localeCompare(b, undefined, { numeric: true })
    const history = (await historyRows).filter(related)
      .sort((a, b) => compare(b.snapshot, a.snapshot) || compare(a.lotWf, b.lotWf))
    if (!history.length) return history
    // lot_wf가 한 번만 나오면 중복일 수 없으므로 원본 파일을 읽지 않는다.
    const current = data.rows.filter(related)
    const waferId = (row) => `${row.line}\u0000${row.lotWf}`
    const seen = new Map()
    for (const row of [...history, ...current]) seen.set(waferId(row), (seen.get(waferId(row)) || 0) + 1)
    const repeated = (rows) => rows.filter((row) => seen.get(waferId(row)) > 1)
    const repeatedHistory = allTimes ? history : repeated(history)
    const [timed, currentRows] = await Promise.all([withTkout(repeatedHistory, config.rawRoots), withTkout(repeated(current), config.rawRoots, known)])
    const timedByRow = new Map(repeatedHistory.map((row, index) => [row, timed[index]]))
    return uniqueHistoryRows(history.map((row) => timedByRow.get(row) || row), currentRows)
  }

  // maps 화면에 나온 최신 결과 행(shown, 진행시간 times)을 기준으로 이력을 모은다. maps와 Daily 칸 조회가 같이 쓴다.
  // history = 화면 챔버 + 필터 범위의 과거 이력, dailyRows = Daily 격자에 세는 행(필터 범위 과거 이력 + 최신 결과 1매 1행).
  async function dailyScope(config, data, filters, shown, times, historyRows) {
    const chambers = [...new Map(shown.filter((row) => text(row.eqpid)).map((row) => [`${row.line}\u0000${row.eqpid}`, row])).values()]
    const shownChamber = (row) => chambers.some((item) => row.line === item.line && sameChamber(row.eqpid, item.eqpid))
    // Daily 격자는 필터(Line·SDWT·PRC_Group) 범위의 과거 이력 전체를 쓴다(오늘 이상 wafer가 없는 챔버도 보여준다).
    const inScope = (row) => selectRows([row], filters).length > 0
    const known = new Map(shown.map((row, index) => [row, times[index] || ""]))
    const history = await relatedHistory(config, data, (row) => shownChamber(row) || inScope(row), known, historyRows, true)
    // Daily 격자 칸에는 화면에 나온 최신 결과 wafer도 설비 진행일로 함께 센다(met_seq가 여러 개인 wafer는 line + lot_wf + 진행시간으로 1매).
    // 이력에서는 최신 결과에 있는 감지를 이미 뺐으므로 두 번 세지 않는다.
    const latestRows = [...new Map(shown.map((row, index) => [`${row.line}\u0000${row.lotWf}\u0000${times[index] || ""}`, { ...row, tkoutTime: times[index] || "", snapshot: data.snapshot }])).values()]
    return { history, shownChamber, dailyRows: [...history.filter(inScope), ...latestRows] }
  }

  async function readWafers(rows, roots) {
    const files = await readFiles(rows, roots, readSource)
    return rows.map((row) => {
      const base = { line: row.line, device: row.device, mainSeq: row.mainSeq, metSeq: row.metSeq, eqpid: row.eqpid, prcGroup: row.prcGroup, lotWf: row.lotWf, clusters: row.clusters, ...(row.snapshot ? { snapshot: row.snapshot } : {}) }
      const { source, error } = files.get(row.path)
      if (error) return { ...base, xy: [], error: error.code === "ENOENT" ? "Source file not found." : error.code === "DEFECT_PATH_DENIED" ? "Path is not allowed." : "Unable to read the source file." }
      const waferRows = lotWfRows(source, row.lotWf)
      return { ...base, ...waferInfo(waferRows, row.lotWf), xy: packPoints(waferRows, row.lotWf) }
    })
  }

  // POST = 판정 저장(덮어쓰기), DELETE = 같은 판정을 다시 눌러 취소(그 판정 행만 지운다).
  async function feedback(req, config) {
    const remove = req.method === "DELETE"
    const user = await currentUser(req)
    const key = feedbackKey(await readJsonBody(req))
    const data = await load(config)
    if (!data.configured) throw requestError(RESULT_NOT_FOUND, 404)
    if (key.snapshot !== data.snapshot) throw requestError(RESULT_CHANGED, 410)
    const row = data.rows.find((item) => ["line", "device", "mainSeq", "metSeq", "lotWf"].every((field) => item[field] === key[field]))
    if (!row) throw requestError("This wafer is not in the results.", 404)
    let result
    try {
      result = await saveFeedback(remove ? { ...key, action: "delete", knoxId: user.knoxId } : { ...key, clusters: row.clustersRaw, knoxId: user.knoxId })
    } catch { result = null }
    if (result?.ok !== true) throw requestError(remove ? FEEDBACK_DELETE_ERROR : FEEDBACK_SAVE_ERROR, 500)
    return remove ? { ok: true, verdict: "" } : { ok: true, verdict: key.verdict }
  }

  return async function handleClusterPc(req, url, config = DEFECT_CLUSTER_PC_CONFIG) {
    const command = url.pathname.slice("/api/defect-spider/cluster-pc/".length)
    if (command === "feedback") {
      if (req.method !== "POST" && req.method !== "DELETE") throw requestError("Method not allowed", 405)
      return feedback(req, config)
    }
    if (req.method !== "GET") throw requestError("Method not allowed", 405)
    if (command === "catalog") {
      const data = await load(config)
      // 화면에서 필터를 고르는 동안 과거 7일 결과 파일을 미리 읽어 둔다(첫 wafer map 조회 시간을 줄인다). 실패해도 maps에서 다시 읽는다.
      if (data.snapshot) loadHistory(config, data.snapshot).catch(() => {})
      // 필터 구성용 값만 보낸다. 파일 경로는 화면에 노출하지 않는다.
      return { ok: true, configured: data.configured, snapshot: data.snapshot || "",
        rows: (data.rows || []).map((row) => [row.line, row.sdwt, row.prcGroup]) }
    }
    if (command === "history") {
      const line = text(url.searchParams.get("line")), eqpid = text(url.searchParams.get("eqpid"))
      if (!line || !eqpid) throw requestError("Select a chamber.")
      const data = await load(config)
      if (!data.configured) throw requestError(RESULT_NOT_FOUND, 404)
      if (text(url.searchParams.get("snapshot")) !== data.snapshot) throw requestError(RESULT_CHANGED, 410)
      // 최근 결과부터 보여준다.
      const selected = await relatedHistory(config, data, (row) => row.line === line && sameChamber(row.eqpid, eqpid))
      return { ok: true, snapshot: data.snapshot, total: selected.length, limit: MAX_WAFERS, wafers: await readWafers(selected.slice(0, MAX_WAFERS), config.rawRoots) }
    }
    if (command !== "maps" && command !== "daily") throw requestError("Unsupported clustered PC request.", 404)
    const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, text(url.searchParams.get(key))]))
    if (!filters.line) throw requestError("Select a Line.")
    if (!filters.sdwt) throw requestError("Select an SDWT.")
    // daily = Daily 격자 과거 칸 1개(설비 진행일 day, PRC 줄 이름 prc, EQP 줄 이름 eqp - PRC 줄 칸이면 빈 값)
    const cell = { day: text(url.searchParams.get("day")), prc: text(url.searchParams.get("prc")), eqp: text(url.searchParams.get("eqp")) }
    if (command === "daily" && (!/^\d{4}-\d{2}-\d{2}$/.test(cell.day) || !cell.prc)) throw requestError("Select a grid cell again.")
    const data = await load(config)
    if (!data.configured) throw requestError(RESULT_NOT_FOUND, 404)
    // 화면이 본 결과와 다른 시각의 결과를 섞어 그리지 않는다.
    if (text(url.searchParams.get("snapshot")) !== data.snapshot) throw requestError(RESULT_CHANGED, 410)
    // page = 1부터. MAX_WAFERS매씩 나눠 보여주고, 마지막 페이지를 넘으면 마지막 페이지를 보낸다.
    const pageText = text(url.searchParams.get("page")) || "1"
    if (!/^\d{1,6}$/.test(pageText) || Number(pageText) < 1) throw requestError("Check the page number.")
    const selected = sortForPages(selectRows(data.rows, filters))
    const page = Math.min(Number(pageText), Math.max(1, Math.ceil(selected.length / MAX_WAFERS)))
    const shown = selected.slice((page - 1) * MAX_WAFERS, page * MAX_WAFERS)
    // 과거 이력 결과 파일은 좌표 파일을 읽는 동안 함께 읽는다.
    const historyRows = loadHistory(config, data.snapshot)
    historyRows.catch(() => {})
    if (command === "daily") {
      // maps와 같은 기준(같은 페이지)으로 격자 행을 다시 모아 그 칸에 센 wafer만 그린다. 매수는 칸 건수와 같다.
      const times = (await withTkout(shown, config.rawRoots)).map((row) => row.tkoutTime)
      const { dailyRows } = await dailyScope(config, data, filters, shown, times, historyRows)
      const cellRows = dailyCellRows(dailyRows, cell)
        .sort((a, b) => (b.tkoutTime || "").localeCompare(a.tkoutTime || "") || a.lotWf.localeCompare(b.lotWf, undefined, { numeric: true }))
      return { ok: true, snapshot: data.snapshot, total: cellRows.length, limit: MAX_WAFERS, wafers: await readWafers(cellRows.slice(0, MAX_WAFERS), config.rawRoots) }
    }
    const wafers = await readWafers(shown, config.rawRoots)
    // history = { eqpid: 과거 7일 이상 wafer 수 }, historyDaily = 필터 아래 일자별 격자용 이력. 화면에 나온 챔버의 이력만 읽고, 이미 읽은 최신 결과 진행시간은 다시 읽지 않는다.
    // 챔버 옆 "과거 7일내 이상건수"(history)는 화면 챔버의 과거 이력만 센다.
    const { history, shownChamber, dailyRows } = await dailyScope(config, data, filters, shown, wafers.map((wafer) => wafer.tkoutTime), historyRows)
    return { ok: true, snapshot: data.snapshot, total: selected.length, limit: MAX_WAFERS, page, wafers, history: historyCounts(history.filter(shownChamber), wafers), historyDaily: historyDaily(dailyRows, now()) }
  }
}

const compress = promisify(gzip)
async function send(req, res, status, body) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Accept-Encoding" }
  let payload = JSON.stringify(body)
  const acceptsGzip = String(req.headers?.["accept-encoding"] || "").split(",").some((entry) => {
    const [encoding, ...parameters] = entry.trim().toLowerCase().split(";")
    const quality = parameters.map((value) => value.trim()).find((value) => value.startsWith("q="))
    return encoding === "gzip" && (quality == null || Number(quality.slice(2)) > 0)
  })
  if (acceptsGzip && payload.length >= 32 * 1024) {
    // 큰 응답(wafer 좌표)만 압축한다.
    payload = await compress(payload, { level: 1 })
    headers["Content-Encoding"] = "gzip"
  }
  res.writeHead(status, headers)
  res.end(payload)
}

function dataErrorMessage(error) {
  if (error.code === "ENOENT") return "File or folder not found. Check the data generation status."
  if (["EACCES", "EPERM"].includes(error.code)) return "No permission to read the file. Check the server read permissions."
  if (error.code === "DEFECT_PATH_DENIED") return "Files outside the allowed data folder cannot be read."
  return "Unable to read the data. Check the parquet file format and settings, then try again."
}

export function createDefectClusterPcHandler({ service = createClusterPcService(), config = DEFECT_CLUSTER_PC_CONFIG } = {}) {
  return async function handleDefectClusterPcRequest(req, res, url) {
    try {
      await send(req, res, 200, await service(req, url, config))
    } catch (error) {
      if (sendCurrentUserError(res, error)) return
      await send(req, res, error.status || 500, { ok: false, error: error.status ? error.message : dataErrorMessage(error) })
    }
  }
}

export const handleDefectClusterPcRequest = createDefectClusterPcHandler()
