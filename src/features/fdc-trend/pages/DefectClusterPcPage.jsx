import { memo, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { ArrowLeft, ArrowUp, BookOpen, ChevronRight, LoaderCircle } from "lucide-react"
import { Link } from "react-router-dom"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useLanguage } from "@/i18n"

import { fetchClusterPcCatalog, fetchClusterPcDaily, fetchClusterPcHistory, fetchClusterPcMaps, saveClusterPcFeedback } from "../api/defectClusterPcApi"
import { saveDefectClickHistory } from "../api/defectSpiderApi"
import { clusterFilterOptions, clusterLabel, dailyHistoryGroups, dailyLevel, groupByHistory, groupByPrcEqp, waferKey, EMPTY_FILTERS, FILTERS, GRID_COLUMNS, NO_EQPID, NO_VALUE } from "../utils/defectClusterPc.mjs"
import "./defect-cluster-pc.css"

const MAP_SIZE = 168          // CSS px
const WAFER_RADIUS_01MM = 1500 // 150mm = 1500 (서버가 0.1mm 정수로 보낸다)
const MIN_CLUSTER_PX = 4       // 1.5mm 창은 map에서 1px 미만이라 최소 크기로 그린다(실제 반경은 카드 글자로 표시)
const ZONE_FILL = "rgba(37, 99, 235, 0.14)"
const CLUSTER_STROKE = "#2563eb"
const CLUSTER_STROKE_MINOR = "#86868b"

export const CLUSTER_PC_TEXT = {
  ko: {
    title: "몰림PC 이상감지", home: "SPIDER 메인으로", refresh: "리스트 새로고침", retry: "다시 시도",
    snapshot: (value) => `Defect SPIDER · 결과 기준 ${value}`, batch: "Defect SPIDER · 몰림PC 일일 배치 결과",
    filters: "몰림PC 필터", notConfigured: "몰림PC 결과 폴더를 찾지 못했습니다. 데이터 생성 상태를 확인하세요.",
    noResults: "몰림으로 검출된 wafer가 없습니다.", loading: "Loading…", noMatch: "일치하는 항목이 없습니다.",
    lineFirst: "Line Name을 먼저 선택하세요.", sdwtFirst: "SDWT를 먼저 선택하세요.",
    limit: (total, limit) => `검출 wafer ${total.toLocaleString()}매 중 ${limit}매만 표시합니다. 필터를 더 좁혀 주세요.`,
    pages: (total, limit) => `검출 wafer ${total.toLocaleString()}매를 한 페이지에 ${limit}매씩 나눠 표시합니다. 번호를 눌러 다음 wafer map을 확인하세요.`,
    pageNav: "wafer map 페이지", page: (page) => `${page} 페이지`,
    prompt: "Line Name과 SDWT를 선택하면 몰림으로 검출된 wafer map을 EQPID별로 표시합니다.",
    mapsLoading: "wafer map을 불러오는 중입니다.", noWafers: "선택 조건에 해당하는 wafer가 없습니다.",
    legend: "몰림으로 검출된 wafer · 파란 원: 군집 창, 파란 음영: 비교 영역",
    groupSummary: (eqps, chambers, wafers) => `EQP ${eqps}개 · 챔버 ${chambers}개 · ${wafers}매`,
    eqpSummary: (chambers, wafers) => `챔버 ${chambers}개 · ${wafers}매`, wafers: (count) => `${count}매`,
    tkout: "설비 진행시간", ucc: (count) => `UCC:${count.toLocaleString()}개`, more: (count) => ` 외 ${count}`, hit: " (몰림 근거)",
    verdict: "몰림PC 판정", correct: "몰림PC 맞음", wrong: "몰림PC 아님", saving: "저장 중…", deleting: "취소 중…", top: "맨 위로",
    reason: "몰림PC 판정 사유 숨기기",
    history: "과거 7일내 이상건수:", historyCount: (count) => `${count.toLocaleString()}건`,
    historyOpen: (chamber, count) => `${chamber} 과거 7일내 이상 ${count}건 wafer map 보기`,
    historyTitle: (chamber) => `${chamber} 과거 7일내 이상 wafer map`, historyDescription: (eqpid) => `EQPID ${eqpid} · 최신 결과 제외 · 최근 결과부터 표시`,
    historyLoading: "과거 wafer map을 불러오는 중입니다.", noHistory: "과거 7일내 이상 이력이 없습니다.", resultTime: "결과 기준",
    none: "(없음)", noEqpid: "(EQPID 없음)", noUnit: "(unit 없음)",
    clickHistoryError: "Defect 클릭이력을 저장하지 못했습니다.",
    sortTitle: "설비호기 정렬 순서", sortPrc: "PRC Group", sortHistory: "7일내 이상건수", historyGroup: "과거 7일내 이상건수 많은 순",
    guide: "몰림PC 알고리즘 설명", guideDescription: "몰림PC 이상감지가 wafer를 판정하는 방법", guidePage: "/cluster-pc-algorithm.html",
    dailyTitle: "과거 7일 Daily 이상건수", dailyDescription: (start, end, latest) => `${start} ~ ${end} 설비 진행일별 이상 wafer 매수(최신 결과 포함) + 마지막 칸: 최신 결과(${latest}) · 선택한 Line·SDWT·PRC_Group의 최신·과거 7일 결과에 나온 EQP 모두 표시 · 과거 칸을 누르면 그 날짜 wafer map 팝업 · 마지막 칸을 누르면 해당 wafer map으로 이동`,
    dailyEqp: "EQP별", dailyLess: "적음", dailyMore: "많음", dailyLegend: "색 진하기: PRC별·EQP별 최대 건수 대비",
    dailyPrcExpand: (label) => `${label} EQP 펼치기`, dailyPrcCollapse: (label) => `${label} EQP 접기`, dailyEmpty: "표시할 항목이 없습니다.",
    dailyCell: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()}건`, dailyTotal: (label, count) => `${label} · 7일 합계 ${count.toLocaleString()}건`,
    dailyCurrent: (label, snapshot, count) => `${label} · 최신 결과 ${snapshot} · ${count.toLocaleString()}매 · 눌러서 wafer map으로 이동`,
    dailyNoCurrent: (label, snapshot) => `${label} · 최신 결과 ${snapshot} · 이상 wafer 없음`,
    dailyPast: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()}건 · 눌러서 wafer map 보기`,
    dailyDialogTitle: (label, day) => `${label} · ${day} 이상 wafer map`,
    dailyDialogDescription: (prc, eqp, day, count) => `PRC_Group ${prc}${eqp ? ` · EQP ${eqp}` : ""} · 설비 진행일 ${day} · 격자 ${count.toLocaleString()}건 · 진행시간 최근 순`,
    dailyDialogEmpty: "이 칸의 이상 wafer가 없습니다. 리스트를 새로고침하세요.",
  },
  en: {
    title: "Clustered PC Anomaly Detection", home: "SPIDER Home", refresh: "Refresh list", retry: "Retry",
    snapshot: (value) => `Defect SPIDER · Results as of ${value}`, batch: "Defect SPIDER · Daily clustered PC batch results",
    filters: "Clustered PC filters", notConfigured: "Clustered PC result folder was not found. Check the data generation status.",
    noResults: "No wafers were detected as clustered.", loading: "Loading…", noMatch: "No matching items.",
    lineFirst: "Select Line Name first.", sdwtFirst: "Select SDWT first.",
    limit: (total, limit) => `Showing only ${limit} of ${total.toLocaleString()} detected wafers. Narrow the filters.`,
    pages: (total, limit) => `${total.toLocaleString()} detected wafers are split into pages of ${limit}. Click a number to view more wafer maps.`,
    pageNav: "Wafer map pages", page: (page) => `Page ${page}`,
    prompt: "Select Line Name and SDWT to show wafer maps detected as clustered, grouped by EQPID.",
    mapsLoading: "Loading wafer maps.", noWafers: "No wafers match the selected conditions.",
    legend: "Wafers detected as clustered · Blue circle: cluster window, blue shading: comparison area",
    groupSummary: (eqps, chambers, wafers) => `${eqps} EQP · ${chambers} chambers · ${wafers} wafers`,
    eqpSummary: (chambers, wafers) => `${chambers} chambers · ${wafers} wafers`, wafers: (count) => `${count} wafers`,
    tkout: "Equipment process time", ucc: (count) => `UCC:${count.toLocaleString()}`, more: (count) => ` +${count} more`, hit: " (clustering evidence)",
    verdict: "Clustered PC verdict", correct: "Clustered PC", wrong: "Not clustered PC", saving: "Saving…", deleting: "Canceling…", top: "Back to top",
    reason: "Hide clustered PC verdict reason",
    history: "Anomalies in past 7 days:", historyCount: (count) => `${count.toLocaleString()}`,
    historyOpen: (chamber, count) => `View ${count} wafer maps detected on ${chamber} in the past 7 days`,
    historyTitle: (chamber) => `${chamber} anomaly wafer maps in the past 7 days`, historyDescription: (eqpid) => `EQPID ${eqpid} · Latest results excluded · Newest first`,
    historyLoading: "Loading past wafer maps.", noHistory: "No anomalies in the past 7 days.", resultTime: "Result time",
    none: "(None)", noEqpid: "(No EQPID)", noUnit: "(No unit)",
    clickHistoryError: "Unable to save Defect click history.",
    sortTitle: "Equipment sort order", sortPrc: "PRC Group", sortHistory: "Anomalies in 7 days", historyGroup: "Most anomalies in past 7 days first",
    guide: "Clustered PC Algorithm Guide", guideDescription: "How Clustered PC Anomaly Detection judges wafers", guidePage: "/cluster-pc-algorithm.en.html",
    dailyTitle: "Daily anomalies in past 7 days", dailyDescription: (start, end, latest) => `${start} ~ ${end} anomalous wafers by process date (incl. latest results) + last column: latest results (${latest}) · All EQPs in the latest and past 7 days of results for the selected Line, SDWT and PRC_Group · Click a past cell to open its wafer maps · Click the last column to go to the wafer maps`,
    dailyEqp: "By EQP", dailyLess: "Less", dailyMore: "More", dailyLegend: "Shade: relative to the highest count among PRCs and EQPs respectively",
    dailyPrcExpand: (label) => `Expand ${label} EQPs`, dailyPrcCollapse: (label) => `Collapse ${label} EQPs`, dailyEmpty: "No items to show.",
    dailyCell: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()}`, dailyTotal: (label, count) => `${label} · ${count.toLocaleString()} in 7 days`,
    dailyCurrent: (label, snapshot, count) => `${label} · Latest results ${snapshot} · ${count.toLocaleString()} wafers · Click to go to the wafer maps`,
    dailyNoCurrent: (label, snapshot) => `${label} · Latest results ${snapshot} · No anomalous wafers`,
    dailyPast: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()} · Click to view the wafer maps`,
    dailyDialogTitle: (label, day) => `${label} · ${day} anomaly wafer maps`,
    dailyDialogDescription: (prc, eqp, day, count) => `PRC_Group ${prc}${eqp ? ` · EQP ${eqp}` : ""} · Process date ${day} · Grid count ${count.toLocaleString()} · Newest process time first`,
    dailyDialogEmpty: "No anomalous wafers in this cell. Refresh the list.",
  },
  "zh-CN": {
    title: "聚集PC异常检测", home: "返回 SPIDER 首页", refresh: "刷新列表", retry: "重试",
    snapshot: (value) => `Defect SPIDER · 结果基准 ${value}`, batch: "Defect SPIDER · 聚集PC每日批处理结果",
    filters: "聚集PC筛选", notConfigured: "未找到聚集PC结果文件夹。请检查数据生成状态。",
    noResults: "没有检测为聚集的晶圆。", loading: "加载中…", noMatch: "没有匹配的项目。",
    lineFirst: "请先选择 Line Name。", sdwtFirst: "请先选择 SDWT。",
    limit: (total, limit) => `检测到 ${total.toLocaleString()} 片晶圆，仅显示 ${limit} 片。请缩小筛选范围。`,
    pages: (total, limit) => `检测到的 ${total.toLocaleString()} 片晶圆按每页 ${limit} 片分页显示。点击页码查看更多晶圆 map。`,
    pageNav: "晶圆 map 分页", page: (page) => `第 ${page} 页`,
    prompt: "选择 Line Name 和 SDWT 后，将按 EQPID 显示检测为聚集的晶圆 map。",
    mapsLoading: "正在加载晶圆 map。", noWafers: "没有符合所选条件的晶圆。",
    legend: "检测为聚集的晶圆 · 蓝色圆圈：聚集窗口，蓝色阴影：比较区域",
    groupSummary: (eqps, chambers, wafers) => `EQP ${eqps} 个 · 腔室 ${chambers} 个 · ${wafers} 片`,
    eqpSummary: (chambers, wafers) => `腔室 ${chambers} 个 · ${wafers} 片`, wafers: (count) => `${count} 片`,
    tkout: "设备进行时间", ucc: (count) => `UCC:${count.toLocaleString()}个`, more: (count) => ` 等 ${count} 个`, hit: "（聚集依据）",
    verdict: "聚集PC判定", correct: "是聚集PC", wrong: "不是聚集PC", saving: "保存中…", deleting: "取消中…", top: "回到顶部",
    reason: "隐藏聚集PC判定依据",
    history: "过去7天内异常数：", historyCount: (count) => `${count.toLocaleString()}件`,
    historyOpen: (chamber, count) => `查看 ${chamber} 过去7天内 ${count} 件异常晶圆 map`,
    historyTitle: (chamber) => `${chamber} 过去7天内异常晶圆 map`, historyDescription: (eqpid) => `EQPID ${eqpid} · 不含最新结果 · 从最近结果开始显示`,
    historyLoading: "正在加载过去的晶圆 map。", noHistory: "过去7天内没有异常记录。", resultTime: "结果基准",
    none: "（无）", noEqpid: "（无 EQPID）", noUnit: "（无 unit）",
    clickHistoryError: "无法保存 Defect 点击记录。",
    sortTitle: "设备号排序方式", sortPrc: "PRC Group", sortHistory: "7天内异常数", historyGroup: "按过去7天内异常数从多到少",
    guide: "聚集PC算法说明", guideDescription: "聚集PC异常检测如何判定晶圆", guidePage: "/cluster-pc-algorithm.zh-CN.html",
    dailyTitle: "过去7天每日异常数", dailyDescription: (start, end, latest) => `${start} ~ ${end} 按设备进行日的异常晶圆数（含最新结果）+ 最后一列：最新结果（${latest}）· 显示所选 Line、SDWT、PRC_Group 在最新及过去7天结果中出现的全部 EQP · 点击过去的格子打开当天的晶圆 map 窗口 · 点击最后一列跳转到对应晶圆 map`,
    dailyEqp: "按EQP", dailyLess: "少", dailyMore: "多", dailyLegend: "颜色深浅：分别相对于 PRC、EQP 的最大数",
    dailyPrcExpand: (label) => `展开 ${label} 的 EQP`, dailyPrcCollapse: (label) => `收起 ${label} 的 EQP`, dailyEmpty: "没有可显示的项目。",
    dailyCell: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()}件`, dailyTotal: (label, count) => `${label} · 7天合计 ${count.toLocaleString()}件`,
    dailyCurrent: (label, snapshot, count) => `${label} · 最新结果 ${snapshot} · ${count.toLocaleString()} 片 · 点击跳转到晶圆 map`,
    dailyNoCurrent: (label, snapshot) => `${label} · 最新结果 ${snapshot} · 无异常晶圆`,
    dailyPast: (label, day, count) => `${label} · ${day} · ${count.toLocaleString()}件 · 点击查看晶圆 map`,
    dailyDialogTitle: (label, day) => `${label} · ${day} 异常晶圆 map`,
    dailyDialogDescription: (prc, eqp, day, count) => `PRC_Group ${prc}${eqp ? ` · EQP ${eqp}` : ""} · 设备进行日 ${day} · 格子 ${count.toLocaleString()}件 · 按进行时间从近到远`,
    dailyDialogEmpty: "此格子没有异常晶圆。请刷新列表。",
  },
}

// 데이터 값은 그대로 두고, 값이 없을 때 쓰는 표시값만 언어에 맞춘다.
const displayValue = (value, t) => (value === NO_VALUE ? t.none : value === NO_EQPID ? t.noEqpid : value)

function Pills({ title, values, selected, onSelect, disabled = false, loading = false, placeholder, t }) {
  return <div className="defect-filter-row" role="group" aria-label={title} aria-busy={loading}>
    <div className="defect-filter-label" data-disabled={disabled || undefined}>{title}{loading && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />}</div>
    <div className="defect-filter-options">
      {!loading && !disabled && values.map((value) => <button type="button" key={value} className="defect-filter-pill" aria-pressed={selected === value} onClick={() => onSelect(value)} title={value}><span>{displayValue(value, t)}</span></button>)}
      {(loading || disabled || !values.length) && <span className="defect-filter-placeholder" role={loading ? "status" : undefined}>{loading ? t.loading : placeholder ?? t.noMatch}</span>}
    </div>
  </div>
}

// 비교 영역(몰림 판정 근거 군집만): 방향 비교 = 45° 부채꼴, 링 비교 = 가장 안쪽 원. 좌표는 mm, y축은 위가 +.
function drawZone(ctx, c, r, cluster) {
  const mm = r / 150
  ctx.fillStyle = ZONE_FILL
  ctx.beginPath()
  if (cluster.zone === "sector") {
    const mid = (cluster.deg * Math.PI) / 180, half = (cluster.width * Math.PI) / 360
    ctx.moveTo(c, c)
    ctx.arc(c, c, r, -(mid + half), -(mid - half))
    ctx.closePath()
  } else if (cluster.zone === "ring") {
    ctx.arc(c, c, cluster.zoneR * mm, 0, Math.PI * 2)
  }
  ctx.fill()
}

function drawCluster(ctx, c, r, cluster) {
  const mm = r / 150
  ctx.strokeStyle = cluster.hit ? CLUSTER_STROKE : CLUSTER_STROKE_MINOR
  ctx.lineWidth = cluster.hit ? 1.5 : 1
  ctx.setLineDash(cluster.hit ? [] : [3, 2])
  ctx.beginPath()
  ctx.arc(c + cluster.x * mm, c - cluster.y * mm, Math.max(MIN_CLUSTER_PX, cluster.r * mm), 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])
}

// canvas 1장에 점을 직접 찍는다(SVG/DOM 점 대비 수천 개도 즉시 그린다).
// 화면에 보일 때만 그려서, wafer가 수백 매여도 첫 화면이 바로 나온다.
// 판정 사유(군집 원, 비교 영역)는 showReason일 때만 그린다.
const WaferCanvas = memo(function WaferCanvas({ xy, clusters, showReason }) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || typeof IntersectionObserver === "undefined") { setVisible(true); return }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setVisible(true); observer.disconnect() }
    }, { rootMargin: "400px 0px" })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !visible) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = MAP_SIZE * ratio
    canvas.height = MAP_SIZE * ratio
    const ctx = canvas.getContext("2d")
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE)
    const c = MAP_SIZE / 2, r = c - 4, scale = r / WAFER_RADIUS_01MM
    ctx.fillStyle = "#fafafa"
    ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = "#d2d2d7"
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(c - r, c); ctx.lineTo(c + r, c); ctx.moveTo(c, c - r); ctx.lineTo(c, c + r); ctx.stroke()
    if (showReason) for (const cluster of clusters) if (cluster.hit) drawZone(ctx, c, r, cluster)
    ctx.strokeStyle = "#52514e"
    ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = "#d9480f"
    for (let i = 0; i < xy.length; i += 2) ctx.fillRect(c + xy[i] * scale - 0.9, c - xy[i + 1] * scale - 0.9, 1.8, 1.8)
    if (showReason) for (const cluster of clusters) drawCluster(ctx, c, r, cluster)
  }, [xy, clusters, showReason, visible])
  return <canvas ref={ref} className="cluster-pc-canvas" style={{ width: MAP_SIZE, height: MAP_SIZE }} aria-hidden="true" />
})

const NO_CLUSTERS = []

const VERDICTS = ["correct", "wrong"]

// 판정 버튼: 저장에 성공한 판정만 눌린 상태로 보여준다(이 화면을 보는 동안만 기억).
// 다른 판정을 누르면 덮어쓰고, 눌린 판정을 다시 누르면 저장을 지우고 눌림을 푼다.
function FeedbackButtons({ state, onSave, t }) {
  return <div className="cluster-pc-feedback" role="group" aria-label={t.verdict}>
    {VERDICTS.map((verdict) => <button type="button" key={verdict} data-verdict={verdict}
      aria-pressed={state?.saved === verdict} disabled={Boolean(state?.saving)} onClick={() => onSave(verdict)}>
      {state?.saving === verdict ? (state.removing ? t.deleting : t.saving) : t[verdict]}
    </button>)}
  </div>
}

// showFeedback = false: 과거 이력 팝업(판정 저장은 최신 결과 wafer만 가능하다), Defect SPIDER 이상 wafer map 팝업
export function WaferCard({ wafer, feedback, onFeedback, showReason, t, language, showFeedback = true }) {
  const count = wafer.xy.length / 2
  const clusters = wafer.clusters || NO_CLUSTERS
  const main = clusters.filter((cluster) => cluster.hit).sort((a, b) => b.zoneRatio - a.zoneRatio)[0]
  const detail = clusters.map((cluster, index) => `#${index + 1} ${clusterLabel(cluster, language)}${cluster.hit ? t.hit : ""}`).join("\n")
  return <figure className="cluster-pc-wafer" title={`${wafer.lotWf}\n${wafer.device} · ${wafer.mainSeq} · ${wafer.metSeq}${detail ? `\n${detail}` : ""}`}>
    {/* map 좌측 상단: 설비 진행시간, device / 우측 상단: wafer 식별값(이전에는 map 하단에 표시, met_step은 좌표 파일의 stepid, 없으면 결과의 met_seq). 값이 없으면 "-". */}
    <div className="cluster-pc-wafer-info">
      {[[...(wafer.snapshot ? [[t.resultTime, wafer.snapshot, " : "]] : []), [t.tkout, wafer.tkoutTime, " : "], ["device", wafer.device]],
        [["main_step", wafer.mainSeq], ["met_step", wafer.stepId || wafer.metSeq], ["lot_id", `${wafer.rootLotId || ""}${wafer.lotId || ""}`], ["slot", wafer.slot]]].map((items, side) =>
        <dl key={side}>{items.map(([label, value, separator = ": "]) => <div key={label}><dt>{label}{separator}</dt><dd>{value || "-"}</dd></div>)}</dl>)}
    </div>
    <WaferCanvas xy={wafer.xy} clusters={clusters} showReason={showReason} />
    {/* map 우측 하단: defect 수(UCC). 좌표 파일을 못 읽었으면 대신 오류를 하단 가운데에 보여준다. */}
    {!wafer.error && <div className="cluster-pc-wafer-ucc">{t.ucc(count)}</div>}
    <figcaption>
      {wafer.error && <span><em>{wafer.error}</em></span>}
      {main && <span className="cluster-pc-reason">{clusterLabel(main, language)}{clusters.length > 1 ? t.more(clusters.length - 1) : ""}</span>}
    </figcaption>
    {showFeedback && <FeedbackButtons state={feedback} onSave={(verdict) => onFeedback(wafer, verdict)} t={t} />}
  </figure>
}

// 과거 이상 wafer map 팝업(챔버의 과거 7일 이력, Daily 격자 과거 칸).
// target = { title, description, empty(이력이 없을 때 문구), load(signal) -> { total, limit, wafers }, grouped(기본 화면처럼 EQP·챔버별로 묶기) } | null
function HistoryDialog({ target, onClose, t, language }) {
  const [state, setState] = useState({ data: null, error: "" })
  const [hiddenReasons, setHiddenReasons] = useState({})
  useEffect(() => { setHiddenReasons({}) }, [state.data])
  useEffect(() => {
    if (!target) return
    const controller = new AbortController()
    let active = true
    setState({ data: null, error: "" })
    target.load(controller.signal).then((data) => {
      // 묶음 여부를 데이터와 함께 둬 팝업이 닫히는 동안에도 같은 모양을 유지한다.
      if (active) setState({ data, error: "", grouped: Boolean(target.grouped) })
    }).catch((error) => {
      if (active && error.name !== "AbortError") setState({ data: null, error: error.message })
    })
    return () => { active = false; controller.abort() }
  }, [target])
  const wafers = state.data?.wafers || []
  const grouped = Boolean(state.grouped)
  const groups = useMemo(() => (state.grouped ? groupByPrcEqp(state.data?.wafers || []) : []), [state])
  const card = (wafer, index, showReason) => <WaferCard key={`${index}|${wafer.snapshot}|${waferKey(wafer)}`} wafer={wafer} showReason={showReason} showFeedback={false} t={t} language={language} />
  return <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open) onClose() }}>
    {/* EQP·챔버 묶음 팝업은 기본 화면과 비슷한 폭으로 넓혀 5칸 격자의 EQP 이름이 가려지지 않게 한다. */}
    <DialogContent className={`cluster-pc-history-dialog ${(target?.grouped ?? grouped) ? "sm:max-w-[min(1560px,calc(100vw-2rem))]" : "sm:max-w-6xl"}`}>
      <DialogHeader>
        <DialogTitle>{target?.title}</DialogTitle>
        <DialogDescription>{target?.description}</DialogDescription>
      </DialogHeader>
      <div>
        {!state.data && !state.error && <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />{t.historyLoading}</p>}
        {state.error && <p role="alert" className="py-12 text-center text-sm text-destructive">{state.error}</p>}
        {state.data && state.data.total > state.data.limit && <p role="status" className="mb-3 text-sm text-amber-900">{t.limit(state.data.total, state.data.limit)}</p>}
        {state.data && !wafers.length && <p className="py-12 text-center text-sm text-muted-foreground">{target?.empty}</p>}
        {grouped && groups.map(([prcGroup, eqps]) => <section key={prcGroup} aria-label={`PRC_Group ${displayValue(prcGroup, t)}`} className="cluster-pc-dialog-group">
          {groups.length > 1 && <h3>{displayValue(prcGroup, t)}</h3>}
          <EqpGrid prcGroup={prcGroup} eqps={eqps} card={card} hiddenReasons={hiddenReasons} t={t}
            onToggleReason={(key) => setHiddenReasons((previous) => ({ ...previous, [key]: !previous[key] }))} />
        </section>)}
        {!grouped && wafers.length > 0 && <div className="cluster-pc-history-grid">
          {wafers.map((wafer, index) => card(wafer, index, false))}
        </div>}
      </div>
    </DialogContent>
  </Dialog>
}

// 필터 아래 과거 7일 Daily 이상건수 격자(GitHub commit 격자 방식). 처음에는 PRC_Group별 합계 줄만 2열로 보여주고,
// PRC_Group 줄마다 펼치면 그 줄 아래에 그 PRC_Group의 EQP별 줄이 나온다(필터를 바꿔 새 결과를 받으면 모두 접는다).
// 과거 7일 칸 뒤 마지막 칸은 최신 결과(현재 wafer map) 매수이고, 누르면 onSelect(종류, 키)로 그 wafer map 위치로 이동한다(0매면 누를 수 없다).
// 과거 칸은 1건 이상이면 누를 수 있고, onOpenDay({ day, prc, eqp, count })로 그 칸에 센 wafer map 팝업을 연다.
const DAILY_LEVELS = [0, 1, 2, 3, 4]

function DailyHistoryDashboard({ wafers, daily, snapshot, onSelect, onOpenDay, t }) {
  const [open, setOpen] = useState(() => new Set())
  useEffect(() => { setOpen(new Set()) }, [daily])
  const toggle = (key) => setOpen((previous) => {
    const next = new Set(previous)
    if (!next.delete(key)) next.add(key)
    return next
  })
  const cards = useMemo(() => dailyHistoryGroups(wafers, daily), [wafers, daily])
  const days = daily.days
  // 색 진하기는 PRC 줄, EQP 줄끼리 각각 최대 건수 대비다.
  const peak = (items) => Math.max(0, ...items.map((item) => Math.max(item.current, ...item.counts)))
  const max = { prc: peak(cards), eqp: peak(cards.flatMap((card) => card.eqps)) }
  const dayHeader = <div className="cluster-pc-daily-row cluster-pc-daily-days" aria-hidden="true">
    <span />{days.map((day) => <span key={day} title={day}>{day.slice(8)}</span>)}<span className="cluster-pc-daily-latest" title={snapshot}>{snapshot.slice(8, 10)}</span>
  </div>
  // labelNode: 이름 칸 대신 그릴 요소(PRC 줄의 펼치기 버튼), prc: 줄이 속한 PRC 이름(EQP 줄 칸을 누를 때 쓴다)
  const row = (kind, item, label, labelNode, prc = item.key) => <div key={item.key} className="cluster-pc-daily-row">
    {labelNode ?? <span className="cluster-pc-daily-label" title={t.dailyTotal(label, item.total)}>{label}</span>}
    {item.counts.map((count, index) => count > 0
      ? <button type="button" key={days[index]} className="cluster-pc-daily-past" data-level={dailyLevel(count, max[kind])}
        aria-label={t.dailyPast(label, days[index], count)} title={t.dailyPast(label, days[index], count)}
        onClick={() => onOpenDay({ day: days[index], prc, eqp: kind === "eqp" ? item.key : "", count })} />
      : <i key={days[index]} role="img" data-level={0} aria-label={t.dailyCell(label, days[index], count)} title={t.dailyCell(label, days[index], count)} />)}
    {item.current > 0
      ? <button type="button" className="cluster-pc-daily-current" data-level={dailyLevel(item.current, max[kind])} onClick={() => onSelect(kind, item.key)}
        aria-label={t.dailyCurrent(label, snapshot, item.current)} title={t.dailyCurrent(label, snapshot, item.current)} />
      : <i role="img" className="cluster-pc-daily-current" data-level={0} aria-label={t.dailyNoCurrent(label, snapshot)} title={t.dailyNoCurrent(label, snapshot)} />}
  </div>
  return <section aria-label={t.dailyTitle} className="defect-scatter-card cluster-pc-daily">
    <div className="defect-scatter-header">
      <div><h2>{t.dailyTitle}</h2><p>{days.length ? t.dailyDescription(days[0], days[days.length - 1], snapshot) : ""}</p></div>
      <div className="cluster-pc-daily-legend" aria-label={t.dailyLegend} title={t.dailyLegend}>
        <span>{t.dailyLess}</span>{DAILY_LEVELS.map((level) => <i key={level} data-level={level} aria-hidden="true" />)}<span>{t.dailyMore}</span>
      </div>
    </div>
    <div className="cluster-pc-daily-cards">
      {!cards.length && <p className="cluster-pc-daily-empty">{t.dailyEmpty}</p>}
      {/* 2열 각각의 맨 위에 날짜 머리줄을 둔다(1열로 줄어드는 좁은 화면에서는 두 번째 머리줄을 숨긴다). */}
      {cards.slice(0, 2).map((card) => <div key={card.key} className="cluster-pc-daily-days-head">{dayHeader}</div>)}
      {cards.map((card, index) => {
        const prc = displayValue(card.key, t)
        const expanded = open.has(card.key)
        const id = `cluster-pc-daily-prc-${index}`
        const toggleLabel = expanded ? t.dailyPrcCollapse(prc) : t.dailyPrcExpand(prc)
        return <div key={card.key} role="group" aria-label={`PRC_Group ${prc}`} className="cluster-pc-daily-prc" data-open={expanded || undefined}>
          {row("prc", card, prc,
            <button type="button" className="cluster-pc-daily-prc-toggle" aria-expanded={expanded} aria-controls={id} aria-label={toggleLabel} title={`${toggleLabel} · ${t.dailyTotal(prc, card.total)}`} onClick={() => toggle(card.key)}>
              <ChevronRight aria-hidden="true" className="size-4" /><span>{prc}</span><small>{card.eqps.length} EQP</small>
            </button>)}
          {expanded && <div id={id} role="group" aria-label={`${prc} ${t.dailyEqp}`} className="cluster-pc-daily-eqps">
            {card.eqps.map((item) => row("eqp", item, item.key, undefined, card.key))}
          </div>}
        </div>
      })}
    </div>
  </section>
}

// PRC_Group 1개의 EQP·챔버(·unit) 묶음 wafer map 격자. 기본 화면과 Daily 격자 과거 칸 팝업이 같이 쓴다.
// 같은 챔버에서 2매 이상이면 챔버 배경을 경고색으로 둔다. card(wafer, index, showReason) = wafer 카드, chamberBadge(chamber) = 챔버 이름 옆 추가 표시.
function EqpGrid({ prcGroup, eqps, card, hiddenReasons, onToggleReason, chamberBadge, t }) {
  // 5칸 격자: EQP 묶음은 챔버 칸 수 합만큼, 챔버 묶음은 wafer 수만큼(각각 최대 5칸) 차지한다.
  return <div className="cluster-pc-eqp-grid" style={{ gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))` }}>
    {eqps.map((eqp) => <div key={eqp.id ?? eqp.eqp} role="group" aria-label={`EQP ${eqp.eqp}`} data-daily-target={`eqp|${eqp.eqp}`} className="cluster-pc-eqp" style={{ gridColumn: `span ${eqp.span}` }}>
      <div className="cluster-pc-eqp-title">
        <div className="cluster-pc-eqp-name"><strong title={eqp.eqp}>{displayValue(eqp.eqp, t)}</strong>
          <button type="button" className="cluster-pc-reason-toggle" aria-pressed={Boolean(hiddenReasons[`${prcGroup}|${eqp.id ?? eqp.eqp}`])} onClick={() => onToggleReason(`${prcGroup}|${eqp.id ?? eqp.eqp}`)}>{t.reason}</button></div>
        <span>{t.eqpSummary(eqp.chambers.length, eqp.count)}</span>
      </div>
      <div className="cluster-pc-chamber-grid" style={{ gridTemplateColumns: `repeat(${eqp.span}, minmax(0, 1fr))` }}>
        {eqp.chambers.map((chamber) => <div key={chamber.eqpid} role="group" aria-label={`EQPID ${chamber.eqpid}`} className={`cluster-pc-chamber${chamber.wafers.length >= 2 ? " cluster-pc-chamber-warning" : ""}`} style={{ gridColumn: `span ${chamber.span}` }}>
          <div className="cluster-pc-chamber-title" title={chamber.eqpid}>
            <div className="cluster-pc-chamber-name"><strong>{displayValue(chamber.chamber, t)}</strong>
              {/* 챔버 이름 옆 추가 표시(기본 화면: 과거 7일내 이상건수). 팝업은 비운다. */}
              {chamberBadge?.(chamber)}
            </div>
            <span>{t.wafers(chamber.wafers.length)}</span>
          </div>
          {/* unit_id가 있는 wafer가 있으면 챔버 안을 unit_id 값별로 묶는다. unit_id가 없는 wafer는 맨 뒤 묶음. */}
          {chamber.units.length
            ? chamber.units.map((unit) => <div key={unit.unit} role="group" aria-label={unit.unit ? `Unit ${unit.unit}` : t.noUnit} className="cluster-pc-unit">
              <div className="cluster-pc-unit-title"><strong>{unit.unit ? `Unit: ${unit.unit}` : t.noUnit}</strong><span>{t.wafers(unit.wafers.length)}</span></div>
              <div className="cluster-pc-eqp-wafers" style={{ gridTemplateColumns: `repeat(${chamber.span}, minmax(0, 1fr))` }}>{unit.wafers.map((wafer, index) => card(wafer, index, !hiddenReasons[`${prcGroup}|${eqp.id ?? eqp.eqp}`]))}</div>
            </div>)
            : <div className="cluster-pc-eqp-wafers" style={{ gridTemplateColumns: `repeat(${chamber.span}, minmax(0, 1fr))` }}>{chamber.wafers.map((wafer, index) => card(wafer, index, !hiddenReasons[`${prcGroup}|${eqp.id ?? eqp.eqp}`]))}</div>}
        </div>)}
      </div>
    </div>)}
  </div>
}

export function DefectClusterPcPage() {
  const { language } = useLanguage()
  const t = CLUSTER_PC_TEXT[language] ?? CLUSTER_PC_TEXT.ko
  const container = useRef(null)
  const [catalog, setCatalog] = useState(null)
  const [catalogError, setCatalogError] = useState("")
  const [catalogVersion, setCatalogVersion] = useState(0)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [maps, setMaps] = useState({ data: null, loading: false, error: "" })
  // wafer map 페이지(서버가 MAX_WAFERS매씩 나눠 보낸다). pageCount는 다음 페이지를 불러오는 동안에도 번호 버튼을 유지하려고 따로 둔다.
  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [feedback, setFeedback] = useState({})   // waferKey -> { saved, saving }. 결과 시각이 바뀌면 비운다.
  // 설비호기 정렬 순서: "prc"(PRC_Group별 묶음, 기본) | "history"(과거 7일내 이상건수 많은 챔버 순)
  const [sortMode, setSortMode] = useState("prc")

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    fetchClusterPcCatalog(controller.signal).then((data) => { if (active) setCatalog(data) }).catch((error) => {
      if (active && error.name !== "AbortError") setCatalogError(error.message)
    })
    return () => { active = false; controller.abort() }
  }, [catalogVersion])

  useEffect(() => {
    if (!catalog?.snapshot || !filters.line || !filters.sdwt) return
    const controller = new AbortController()
    let active = true
    fetchClusterPcMaps(catalog.snapshot, filters, page, controller.signal).then((data) => {
      if (!active) return
      setMaps({ data, loading: false, error: "" })
      setPageCount(Math.max(1, Math.ceil(data.total / data.limit)))
    }).catch((error) => {
      if (active && error.name !== "AbortError") setMaps({ data: null, loading: false, error: error.message })
    })
    return () => { active = false; controller.abort() }
  }, [catalog?.snapshot, filters, page])

  useEffect(() => { setFeedback({}) }, [catalog?.snapshot])
  // 선택한 화면이 표시되면 클릭이력을 한 번만 저장한다(l0_spider와 같은 방식).
  const recordedView = useRef(null)
  const clickHistoryError = useRef(t.clickHistoryError)
  clickHistoryError.current = t.clickHistoryError
  useEffect(() => {
    if (!maps.data || !filters.line || !filters.sdwt || recordedView.current === filters) return
    recordedView.current = filters
    void saveDefectClickHistory({ app: "cluster-pc", line: filters.line, prcGroup: filters.prcGroup }).catch(() => {
      toast.error(clickHistoryError.current)
    })
  }, [maps.data, filters])
  // EQP별 "몰림PC 판정 사유 숨기기" 여부. 새 wafer map을 받으면 모두 판정 사유를 보여주는 상태로 시작한다.
  const [hiddenReasons, setHiddenReasons] = useState({})
  useEffect(() => { setHiddenReasons({}) }, [maps.data])
  const toggleReason = (key) => setHiddenReasons((previous) => ({ ...previous, [key]: !previous[key] }))
  // 과거 이상 wafer map 팝업 대상(챔버의 과거 7일 이력 또는 Daily 격자 과거 칸)
  const [historyTarget, setHistoryTarget] = useState(null)
  const openChamberHistory = (line, eqpid, chamber) => {
    const snapshot = catalog?.snapshot
    setHistoryTarget({ title: t.historyTitle(chamber), description: t.historyDescription(eqpid), empty: t.noHistory,
      load: (signal) => fetchClusterPcHistory(snapshot, line, eqpid, signal) })
  }
  const openDailyCell = ({ day, prc, eqp, count }) => {
    const { snapshot, page: viewPage } = maps.data, viewFilters = filters
    const prcLabel = displayValue(prc, t)
    setHistoryTarget({ title: t.dailyDialogTitle(eqp || prcLabel, day), description: t.dailyDialogDescription(prcLabel, eqp, day, count), empty: t.dailyDialogEmpty,
      grouped: true, load: (signal) => fetchClusterPcDaily(snapshot, viewFilters, viewPage, { day, prc, eqp }, signal) })
  }
  // 몰림PC 알고리즘 설명 팝업
  const [guideOpen, setGuideOpen] = useState(false)
  // Daily 격자 마지막 칸(최신 결과)을 누르면 그 PRC/EQP/챔버의 wafer map 위치로 스크롤한다.
  // "7일내 이상건수" 정렬에는 PRC_Group 묶음이 없으므로 PRC를 누르면 PRC Group 정렬로 바꾼 뒤 이동한다.
  const [dailyTarget, setDailyTarget] = useState(null)
  function selectDaily(kind, key) {
    if (kind === "prc" && sortMode !== "prc") setSortMode("prc")
    setDailyTarget({ id: `${kind}|${key}` })
  }

  async function saveFeedback(wafer, verdict) {
    const key = waferKey(wafer)
    const remove = feedback[key]?.saved === verdict
    setFeedback((previous) => ({ ...previous, [key]: { ...previous[key], saving: verdict, removing: remove } }))
    try {
      await saveClusterPcFeedback({ snapshot: catalog.snapshot, wafer, verdict, remove })
      setFeedback((previous) => ({ ...previous, [key]: { saved: remove ? undefined : verdict } }))
    } catch (error) {
      setFeedback((previous) => ({ ...previous, [key]: { saved: previous[key]?.saved } }))
      toast.error(error.message)
    }
  }

  const options = useMemo(() => clusterFilterOptions(catalog?.rows || [], filters), [catalog, filters])
  const prcGroups = useMemo(() => sortMode === "history"
    ? (maps.data?.wafers.length ? [[t.historyGroup, groupByHistory(maps.data.wafers, maps.data.history)]] : [])
    : groupByPrcEqp(maps.data?.wafers || []), [maps.data, sortMode, t])
  useEffect(() => {
    if (!dailyTarget) return
    const target = [...(container.current?.querySelectorAll("[data-daily-target]") || [])].find((element) => element.dataset.dailyTarget === dailyTarget.id)
    target?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [dailyTarget, prcGroups])
  const card = (wafer, index, showReason) => <WaferCard key={`${index}|${waferKey(wafer)}`} wafer={wafer} feedback={feedback[waferKey(wafer)]} onFeedback={saveFeedback} showReason={showReason} t={t} language={language} />

  // 상위 필터를 바꾸면 하위 필터는 처음 값(SDWT는 미선택, PRC_Group은 ALL)으로 되돌린다.
  function select(key, value) {
    const index = FILTERS.findIndex((filter) => filter.key === key)
    const next = { ...filters, [key]: value }
    for (const filter of FILTERS.slice(index + 1)) next[filter.key] = EMPTY_FILTERS[filter.key]
    setMaps({ data: null, loading: Boolean(next.line && next.sdwt), error: "" })
    setPage(1)
    setPageCount(1)
    setFilters(next)
  }
  function selectPage(value) {
    if (value === page) return
    setMaps({ data: null, loading: true, error: "" })
    setPage(value)
    container.current?.scrollTo({ top: 0 })
  }
  function refresh() {
    setFilters(EMPTY_FILTERS)
    setPage(1)
    setPageCount(1)
    setMaps({ data: null, loading: false, error: "" })
    setCatalog(null)
    setCatalogError("")
    setCatalogVersion((value) => value + 1)
  }

  const waferCount = maps.data?.wafers.length || 0
  return <div ref={container} className="defect-list-page relative flex h-full min-h-0 min-w-0 flex-col overflow-y-auto">
    <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-card py-4 pl-6 pr-20">
      <div><h1 className="text-xl font-semibold">{t.title}</h1><p className="defect-list-description">{catalog?.snapshot ? t.snapshot(catalog.snapshot) : t.batch}</p></div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={refresh}>{t.refresh}</Button>
        <Button variant="outline" size="sm" asChild><Link to="/"><ArrowLeft className="size-4" aria-hidden="true" />{t.home}</Link></Button>
      </div>
    </header>
    <section aria-label={t.filters} className="defect-filters">
      {catalogError && <div role="alert" className="defect-filter-error"><span>{catalogError}</span><button type="button" className="defect-filter-pill" onClick={refresh}>{t.retry}</button></div>}
      {catalog?.configured === false && <p role="status" className="defect-filter-notice">{t.notConfigured}</p>}
      {catalog?.configured && !catalog.rows.length && <p role="status" className="defect-filter-notice">{t.noResults}</p>}
      {/* 필터 오른쪽 빈 공간: 몰림PC 알고리즘 설명(public/cluster-pc-algorithm*.html) 팝업 버튼 */}
      <div className="cluster-pc-filter-body">
      <div className="defect-filter-rows">
        <Pills t={t} title="Line Name" values={options.line} selected={filters.line} loading={!catalog && !catalogError} onSelect={(value) => select("line", value)} />
        <Pills t={t} title="SDWT" values={filters.line ? options.sdwt : []} selected={filters.sdwt} disabled={!filters.line} placeholder={!filters.line ? t.lineFirst : undefined} onSelect={(value) => select("sdwt", value)} />
        <Pills t={t} title="PRC_Group" values={["ALL", ...options.prcGroup]} selected={filters.prcGroup} disabled={!filters.line || !filters.sdwt} placeholder={!filters.line ? t.lineFirst : !filters.sdwt ? t.sdwtFirst : undefined} onSelect={(value) => select("prcGroup", value)} />
        <div className="defect-filter-row" role="group" aria-label={t.sortTitle}>
          <div className="defect-filter-label">{t.sortTitle}</div>
          <div className="defect-filter-options">
            {[["prc", t.sortPrc], ["history", t.sortHistory]].map(([mode, label]) => <button type="button" key={mode} className="defect-filter-pill" aria-pressed={sortMode === mode} onClick={() => setSortMode(mode)} title={label}><span>{label}</span></button>)}
          </div>
        </div>
      </div>
      <Button type="button" variant="outline" className="cluster-pc-guide-button" onClick={() => setGuideOpen(true)}><BookOpen aria-hidden="true" className="size-5" />{t.guide}</Button>
      </div>
    </section>
    <main className="defect-list-content space-y-4">
      {maps.data && maps.data.total > maps.data.limit && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        {t.pages(maps.data.total, maps.data.limit)}
      </div>}
      {/* 설비별 SPEC내 이상감지와 같은 숫자 버튼 페이지 이동 */}
      {pageCount > 1 && filters.line && filters.sdwt && <nav className="flex flex-wrap items-center justify-center gap-1 rounded-xl border bg-background px-3 py-2" aria-label={t.pageNav}>
        {Array.from({ length: pageCount }, (_, index) => index + 1).map((value) => <Button key={value} type="button" size="sm" className="size-8 p-0"
          variant={page === value ? "default" : "outline"} aria-label={t.page(value)} aria-current={page === value ? "page" : undefined} onClick={() => selectPage(value)}>{value}</Button>)}
      </nav>}
      {maps.data?.historyDaily && waferCount > 0 && <DailyHistoryDashboard wafers={maps.data.wafers} daily={maps.data.historyDaily} snapshot={maps.data.snapshot} onSelect={selectDaily} onOpenDay={openDailyCell} t={t} />}
      {(!filters.line || !filters.sdwt) && <p className="py-20 text-center text-sm text-muted-foreground">{t.prompt}</p>}
      {maps.loading && <p role="status" className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />{t.mapsLoading}</p>}
      {maps.error && <div role="alert" className="py-12 text-center text-sm"><p className="text-destructive">{maps.error}</p><Button className="mt-4" variant="outline" onClick={() => { setMaps({ data: null, loading: true, error: "" }); setFilters({ ...filters }) }}>{t.retry}</Button></div>}
      {maps.data && !waferCount && <p className="py-20 text-center text-sm text-muted-foreground">{t.noWafers}</p>}
      {prcGroups.map(([prcGroup, eqps]) => <section key={prcGroup} aria-label={sortMode === "history" ? prcGroup : `PRC_Group ${prcGroup}`} data-daily-target={sortMode === "history" ? undefined : `prc|${prcGroup}`} className="defect-scatter-card cluster-pc-group">
        <div className="defect-scatter-header"><div><h2>{displayValue(prcGroup, t)}</h2><p>{t.legend}</p></div>
          <span>{t.groupSummary(new Set(eqps.map((eqp) => eqp.eqp)).size, eqps.reduce((sum, eqp) => sum + eqp.chambers.length, 0), eqps.reduce((sum, eqp) => sum + eqp.count, 0))}</span></div>
        <EqpGrid prcGroup={prcGroup} eqps={eqps} card={card} hiddenReasons={hiddenReasons} onToggleReason={toggleReason} t={t}
          chamberBadge={(chamber) => {
            // 과거 7일 이상 wafer 수. 1건 이상이면 눌러서 그 wafer map을 팝업으로 본다.
            const count = maps.data.history?.[chamber.eqpid], label = displayValue(chamber.chamber, t)
            return typeof count === "number" && <span className="cluster-pc-history">{t.history}
              {count > 0
                ? <button type="button" aria-label={t.historyOpen(label, count)} onClick={() => openChamberHistory(chamber.wafers[0].line, chamber.eqpid, label)}>{t.historyCount(count)}</button>
                : <b>{t.historyCount(0)}</b>}</span>
          }} />
      </section>)}
    </main>
    <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
      <DialogContent className="cluster-pc-guide-dialog sm:max-w-[1040px]">
        <DialogHeader>
          <DialogTitle>{t.guide}</DialogTitle>
          <DialogDescription className="sr-only">{t.guideDescription}</DialogDescription>
        </DialogHeader>
        {/* 팝업을 열면 포커스가 iframe 안으로 들어가 Esc가 팝업에 전달되지 않는다. 같은 출처 페이지라 안에서 Esc를 받아 닫는다. */}
        <iframe src={t.guidePage} title={t.guide} className="cluster-pc-guide-frame"
          onLoad={(event) => event.currentTarget.contentWindow?.addEventListener("keydown", (key) => { if (key.key === "Escape") setGuideOpen(false) })} />
      </DialogContent>
    </Dialog>
    <HistoryDialog target={historyTarget} onClose={() => setHistoryTarget(null)} t={t} language={language} />
    <button type="button" className="defect-back-to-top" aria-label={t.top} title={t.top} onClick={() => container.current?.scrollTo({ top: 0, behavior: "smooth" })}><ArrowUp aria-hidden="true" className="size-4" /></button>
  </div>
}
