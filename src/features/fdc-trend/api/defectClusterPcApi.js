// Defect SPIDER 몰림PC 이상감지 API (server/defectClusterPc.mjs)
async function get(resource, params, signal) {
  let response
  try { response = await fetch(`/api/defect-spider/cluster-pc/${resource}?${new URLSearchParams(params)}`, { signal, cache: "no-store" }) }
  catch (error) {
    if (error.name === "AbortError") throw error
    throw new Error("Unable to connect to the server.")
  }
  let body
  try { body = await response.json() }
  catch (error) {
    if (error.name === "AbortError") throw error
    throw new Error("Unable to read the server response. Try again later.")
  }
  if (!body || typeof body !== "object") throw new Error("Unable to read the server response. Try again later.")
  if (!response.ok || !body.ok) throw new Error(body.error || body.message || "Unable to load clustered PC data.")
  return body
}

export const fetchClusterPcCatalog = (signal) => get("catalog", {}, signal)
// page = 1부터, 한 페이지에 최대 limit(400)매
export const fetchClusterPcMaps = (snapshot, filters, page, signal) => get("maps", { snapshot, ...filters, page }, signal)
// 챔버(eqpid)의 과거 7일 몰림 wafer map(최신 결과 제외)
export const fetchClusterPcHistory = (snapshot, line, eqpid, signal) => get("history", { snapshot, line, eqpid }, signal)
// Daily 격자 과거 칸 1개의 wafer map. page = 격자를 받은 maps 페이지, cell = { day: "YYYY-MM-DD", prc: PRC 줄 이름, eqp: EQP 줄 이름(PRC 줄 칸이면 빈 값) }
export const fetchClusterPcDaily = (snapshot, filters, page, { day, prc, eqp = "" }, signal) => get("daily", { snapshot, ...filters, page, day, prc, ...(eqp ? { eqp } : {}) }, signal)

// verdict: "correct"(몰림PC 맞음) | "wrong"(몰림PC 아님). remove = true면 저장된 그 판정을 지운다(같은 버튼을 다시 누른 경우).
export async function saveClusterPcFeedback({ snapshot, wafer, verdict, remove = false }) {
  const response = await fetch("/api/defect-spider/cluster-pc/feedback", {
    method: remove ? "DELETE" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ snapshot, line: wafer.line, device: wafer.device, mainSeq: wafer.mainSeq, metSeq: wafer.metSeq, lotWf: wafer.lotWf, verdict }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.ok !== true) throw new Error(body?.error || body?.message || (remove ? "Unable to cancel the clustered PC verdict." : "Unable to save the clustered PC verdict."))
  return body
}
