import { getApiErrorMessage } from "./errorMessage.js"

// date: "YYYY-MM-DD"(과거 날짜 조회). 비우면 오늘 폴더를 쓴다.
function buildParams({ line, pathSdwt, step, date, prcGroup, mainSeq, metSeq }) {
  const params = new URLSearchParams({ line, pathSdwt })
  if (step) params.set("step", step)
  if (date) params.set("date", date)
  if (prcGroup) params.set("prcGroup", prcGroup)
  if (mainSeq === null) params.set("mainAll", "1")
  else if (mainSeq) params.set("mainSeq", mainSeq)
  if (metSeq === null) params.set("metAll", "1")
  else if (metSeq) params.set("metSeq", metSeq)
  return params
}

// 달력에서 고를 수 있는 과거 이상감지 날짜 목록("YYYY-MM-DD", 최신 날짜부터)
export async function fetchDefectDates({ step, signal }) {
  const response = await fetch(`/api/defect-dates${step ? `?${new URLSearchParams({ step })}` : ""}`, {
    headers: { Accept: "application/json" }, signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(getApiErrorMessage(payload, "Unable to load the anomaly detection dates."))
  return payload.dates ?? []
}

export async function fetchDefectFilters({ signal, ...selection }) {
  const params = buildParams(selection)
  const response = await fetch(`/api/defect-filters?${params}`, {
    headers: { Accept: "application/json" }, signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(getApiErrorMessage(payload, "이상감지 리스트를 불러올 수 없습니다."))
    error.sourcePath = typeof payload.source_path === "string" ? payload.source_path : ""
    throw error
  }
  return payload
}

export async function fetchDefectFile({ filePath, signal, ...selection }) {
  const params = buildParams(selection)
  params.set("filePath", filePath)
  const response = await fetch(`/api/defect-file?${params}`, {
    headers: { Accept: "application/json" }, signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(getApiErrorMessage(payload, "파일을 읽을 수 없습니다."))
  return payload
}

// 차트 빨간 점(NG) wafer의 map 좌표. 좌표가 없는 wafer는 서버가 빼고 보낸다.
export async function fetchDefectMaps({ filePath, eqpCh, signal, ...selection }) {
  const params = buildParams(selection)
  params.set("filePath", filePath)
  params.set("eqpCh", eqpCh)
  const response = await fetch(`/api/defect-map?${params}`, {
    headers: { Accept: "application/json" }, signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(getApiErrorMessage(payload, "wafer map을 불러올 수 없습니다."))
  return payload
}

// Defect SPIDER 클릭이력 저장(server/defectClickHistory.mjs). app: "all-line-chambers" | "post-depo-pc" | "cluster-pc"
export async function saveDefectClickHistory({ app, line, prcGroup }) {
  const response = await fetch("/api/defect-spider/click-history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app, line, prcGroup }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.ok !== true || !Number.isFinite(Number(body.affectedRows)) || Number(body.affectedRows) < 1) {
    throw new Error("Unable to save Defect click history.")
  }
  return body
}
