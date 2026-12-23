import { readdir, stat } from "node:fs/promises"

export const DEFECT_FAIL_LIST_ROOT = "/appdata/abnormal_trend/pic/defect/fail_list_all_scs"
export const DEFECT_DEPO_FAIL_LIST_ROOT = "/appdata/abnormal_trend/pic/defect/fail_list_all_depo_scs"

// step 값이 없거나 "depo"가 아니면 기존 관리스탭 목록을 사용한다.
export function getDefectFailListRoot(step) {
  return step === "depo" ? DEFECT_DEPO_FAIL_LIST_ROOT : DEFECT_FAIL_LIST_ROOT
}

// Accept both "yyyy-mm-dd HH:mm" and "yyyy-mm-dd : HH:mm" folder names.
const FOLDER_NAME = /^(\d{4}-\d{2}-\d{2})\s+(?::\s*)?([01]\d|2[0-3]):([0-5]\d)$/

export function resolveDefectFailListPath(entries, now = new Date(), root = DEFECT_FAIL_LIST_ROOT) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now)
  const datePart = (type) => parts.find((part) => part.type === type).value
  const today = `${datePart("year")}-${datePart("month")}-${datePart("day")}`
  const candidates = entries.flatMap((entry) => {
    if (!entry.isDirectory()) return []
    const match = FOLDER_NAME.exec(entry.name)
    return match?.[1] === today ? [{ name: entry.name, time: `${match[2]}:${match[3]}` }] : []
  }).sort((a, b) => b.time.localeCompare(a.time) || b.name.localeCompare(a.name))
  if (!candidates.length) {
    const error = new Error(`오늘(${today}, 한국시간)의 이상감지 목록 폴더가 없습니다.`)
    error.code = "DEFECT_LIST_UNAVAILABLE"
    throw error
  }
  return `${root}/${candidates[0].name}/fail_list.parquet`
}

// 과거 이력 조회: fail_list.parquet가 있는 최신 날짜부터 HISTORY_MONTHS개월 이내에서, 날짜마다 그 파일이 있는 가장 늦은 폴더 1개를 쓴다.
export const HISTORY_MONTHS = 3
function monthsBefore(day, months) {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1 - months, date)).toISOString().slice(0, 10)
}

// 날짜("YYYY-MM-DD") -> 그 날짜의 폴더 이름(늦은 시각부터). 날짜는 최신부터 둔다.
function foldersByDay(entries) {
  const folders = entries.flatMap((entry) => {
    const match = entry.isDirectory() && FOLDER_NAME.exec(entry.name)
    return match ? [{ name: entry.name, day: match[1], time: `${match[2]}:${match[3]}` }] : []
  }).sort((a, b) => b.day.localeCompare(a.day) || b.time.localeCompare(a.time) || b.name.localeCompare(a.name))
  const days = new Map()
  for (const { name, day } of folders) days.set(day, [...(days.get(day) ?? []), name])
  return days
}

async function dayListPath(root, names, inspect) {
  for (const name of names) {
    const path = `${root}/${name}/fail_list.parquet`
    try {
      if ((await inspect(path)).isFile()) return path
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  return ""
}

// 조회 기간 안의 날짜 폴더. 결과 파일이 하나도 없으면 빈 배열.
async function historyDays(root, readDirectory, inspect) {
  const days = [...foldersByDay(await readDirectory(root, { withFileTypes: true }))]
  for (const [index, [latest, names]] of days.entries()) {
    if (!await dayListPath(root, names, inspect)) continue
    const cutoff = monthsBefore(latest, HISTORY_MONTHS)
    return days.slice(index).filter(([day]) => day >= cutoff)
  }
  return []
}

// 달력에서 고를 수 있는 날짜 목록(최신 날짜부터).
export async function listDefectDates({ readDirectory = readdir, inspect = stat, step = "" } = {}) {
  const root = getDefectFailListRoot(step)
  const days = await historyDays(root, readDirectory, inspect)
  const paths = await Promise.all(days.map(([, names]) => dayListPath(root, names, inspect)))
  return days.filter((_, index) => paths[index]).map(([day]) => day)
}

// date: "YYYY-MM-DD"면 그 날짜 폴더, 비우면 오늘(한국시간) 폴더.
export async function getDefectFailListPath(_line, { readDirectory = readdir, inspect = stat, now = new Date(), step = "", date = "" } = {}) {
  const root = getDefectFailListRoot(step)
  if (date) {
    const names = new Map(await historyDays(root, readDirectory, inspect)).get(date)
    const path = names ? await dayListPath(root, names, inspect) : ""
    if (path) return path
    const error = new Error("No anomaly results exist for the selected date, or it is outside the last 3 months. Select another date.")
    error.code = "DEFECT_SNAPSHOT_DATE"
    throw error
  }
  const entries = await readDirectory(root, { withFileTypes: true })
  return resolveDefectFailListPath(entries, now, root)
}
