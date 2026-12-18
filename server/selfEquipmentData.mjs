import { matchesFilterSearch, readFilterSearchParams } from "../src/features/fdc-trend/utils/filterSearch.mjs"
import { createReadStream, existsSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"

import {
  asyncBufferFromFile,
  parquetMetadataAsync,
  parquetReadObjects,
  parquetSchema,
} from "hyparquet"
import { compressors } from "hyparquet-compressors"

import {
  SPIDER_DATA_PATH_TEMPLATES,
  buildTeamErdPath,
} from "../src/config/spiderDataPaths.mjs"
import { getLruEntry, setLruEntry } from "./boundedCache.mjs"
import { areDbConnectionsEnabled } from "./dataConnections.mjs"
import { assertKnownMappingLineSdwt, readLineMapping } from "./mappingConfig.mjs"
import { createSafeApiError } from "./safeApiError.mjs"
import {
  EQP_REFERENCE_COLUMNS,
  createEqpReferenceChannelResolver,
  createEqpReferencePrcGroupResolver,
  readEqpReferenceRows,
  resolveEqpReferenceProjection,
} from "./eqpReference.mjs"
import { excludeSensorRows, readSensorExclusionConfig } from "./sensorExclusionConfig.mjs"
import { normalizeEqpChKey } from "../src/features/fdc-trend/utils/myEqpReferenceMatching.mjs"
import {
  SELF_SKIP_LIST_PATH_SDWT,
  listPassHistoryRecords,
  parsePassHistoryPath,
} from "./passHistory.mjs"

export const TEAM_ERD_COLUMNS = Object.freeze([
  "sdwt",
  "desc",
  "ver",
  "recipe_id",
  "priority",
  "sensor",
  "step",
  "eqp",
  "file_path",
  "line_rev",
  "status",
  "reason",
])
export { EQP_REFERENCE_COLUMNS, resolveEqpReferenceProjection }

const PIC_FILE_ROOT = "/appdata/abnormal_trend/pic"
const ERD_FILE_ROOT = "/appdata/abnormal_trend/pic/erd_xian"
const ERD_BACKUP_ROOT = "/appdata/abnormal_trend/pic/backup"
const SELF_EQUIPMENT_PATH_ROOT = process.env.SCS_SELF_EQUIPMENT_PATH_ROOT
  ?? SPIDER_DATA_PATH_TEMPLATES.selfEquipmentIndexRoot
const SELF_EQUIPMENT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?$/
const ALL_EQP_CHANNELS = "ALL"
const ALL_SENSORS = "ALL"
const ALL_CH_STEPS = "ALL"
const PARQUET_CACHE_MAX_ENTRIES = 16
const ERD_SCATTER_CACHE_MAX_ENTRIES = 1
const ERD_HISTORY_CACHE_MAX_ENTRIES = 1
export const SKIP_EXCLUSION_DURATION_MS = 3 * 24 * 60 * 60 * 1000
const parquetCache = new Map()
const erdScatterCache = new Map()
const erdScatterPending = new Map()
const erdHistoryCache = new Map()
const erdHistoryPending = new Map()

const imageMimeTypes = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  res.end(JSON.stringify(payload))
}

function assertPathSegment(name, value) {
  if (!value || value.includes("/") || value.includes("\\") || value.includes("..")) {
    throw new Error(`${name} is invalid.`)
  }
}

function normalizeTextValue(value) {
  return value === null || value === undefined ? "" : String(value).trim()
}

export function normalizeSelfEquipmentFilePath(filePath) {
  return normalizeTextValue(filePath).replaceAll("/pic_server2/", "/pic/")
}

export function isDirectSkipListErdPathAllowed(filePath) {
  const resolvedPath = resolve(normalizeSelfEquipmentFilePath(filePath))
  return resolvedPath.startsWith(`${ERD_FILE_ROOT}/`)
}

export function getSelfEquipmentLatestDateFromFilePath(filePath) {
  return relative(PIC_FILE_ROOT, resolve(normalizeSelfEquipmentFilePath(filePath)))
    .split(sep)
    .find((segment) => SELF_EQUIPMENT_DATE_PATTERN.test(segment)) ?? ""
}

export function normalizeTeamErdRow(row, { line, pathSdwt, displaySdwt }) {
  return {
    sdwt: normalizeTextValue(displaySdwt),
    desc: normalizeTextValue(row.desc),
    ver: normalizeTextValue(row.ver),
    recipe_id: normalizeTextValue(row.recipe_id),
    priority: normalizeTextValue(row.priority),
    sensor: normalizeTextValue(row.sensor),
    step: normalizeTextValue(row.step),
    eqp: normalizeTextValue(row.eqp),
    prc_group: normalizeTextValue(row.prc_group),
    status: normalizeTextValue(row.status),
    reason: normalizeTextValue(row.reason),
    file_path: normalizeSelfEquipmentFilePath(row.file_path),
    line_rev: normalizeTextValue(line),
    path_sdwt: normalizeTextValue(pathSdwt),
    latest_date: getSelfEquipmentLatestDateFromFilePath(row.file_path),
  }
}

export function getTeamErdEqpJoinKey(value) {
  return normalizeTextValue(value).replace(/\.png$/i, "").split("-", 1)[0]
}

// PRC Group은 eqp와 같은 기준정보 eqp_ch(챔버 단위)로 먼저 정하고, eqp_ch가 기준정보에 없으면 eqp의 첫 하이픈 앞 값(eqp_id)으로 정한다.
// eqp_ch = 맞은 기준정보 eqp_ch 값(없으면 빈 값). EQP 필터 목록과 선택에 쓴다.
export function joinTeamErdRowsWithEqpReference(rows, referenceRows) {
  const resolvePrcGroup = createEqpReferencePrcGroupResolver(referenceRows)
  const resolveChannel = createEqpReferenceChannelResolver(referenceRows)

  return rows.map((row) => {
    const channel = resolveChannel({ sdwt: row.sdwt, eqp: row.eqp })
    return {
      ...row,
      eqp_ch: channel?.eqpCh ?? "",
      prc_group: channel ? channel.prcGroup : resolvePrcGroup({
        sdwt: row.sdwt,
        main: getTeamErdEqpJoinKey(row.eqp),
      }),
    }
  })
}

// EQP 필터 값: 기준정보 eqp_ch(없으면 원래 eqp). 선택값 비교는 .png·대소문자·구분자를 무시한다(이전 eqp 값으로 온 선택도 맞춘다).
const eqpChannelOf = (row) => row.eqp_ch || row.eqp

function normalizeSkipEqp(value) {
  return String(value ?? "").trim().replace(/\.png$/i, "")
}

function buildSkipComparisonKey(row, { includeVersion = true } = {}) {
  let pathValues = null
  if (!row.latest_date && row.file_path) {
    try {
      pathValues = parsePassHistoryPath(row.file_path)
    } catch {
      pathValues = null
    }
  }
  const values = [
    row.line_rev ?? row.line_id,
    pathValues?.sdwt ?? row.sdwt,
    pathValues?.desc ?? row.desc,
    ...(includeVersion ? [pathValues?.ver ?? row.ver] : []),
    row.recipe_id,
    row.priority,
    row.sensor,
    row.step,
    normalizeSkipEqp(row.eqp),
  ]
  return values.map((value) => String(value ?? "").trim()).join("\u0000")
}

function parseDatabaseDate(value) {
  if (value instanceof Date) return value.getTime()
  const text = String(value ?? "").trim()
  if (!text) return Number.NaN
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? text.replace(" ", "T")
    : text)
}

export function excludeRecentlySkippedRows(
  rows,
  passRecords,
  nowMs = Date.now(),
  durationMs = SKIP_EXCLUSION_DURATION_MS,
) {
  const activeRecords = passRecords.filter((record) => {
    const execDateMs = parseDatabaseDate(record.exec_date)
    const elapsedMs = nowMs - execDateMs
    return Number.isFinite(execDateMs) && elapsedMs >= 0 && elapsedMs < durationMs
  })
  const activeSkipKeys = new Set(
    activeRecords
      .filter((record) => normalizeTextValue(record.ver))
      .map((record) => buildSkipComparisonKey(record)),
  )
  const legacySkipKeys = new Set(
    activeRecords
      .filter((record) => !normalizeTextValue(record.ver))
      .map((record) => buildSkipComparisonKey(record, { includeVersion: false })),
  )

  return activeSkipKeys.size || legacySkipKeys.size
    ? rows.filter((row) => (
        !activeSkipKeys.has(buildSkipComparisonKey(row))
        && !legacySkipKeys.has(buildSkipComparisonKey(row, { includeVersion: false }))
      ))
    : rows
}

export function resolveTeamErdPath(
  { line, pathSdwt },
  pathRoot = SELF_EQUIPMENT_PATH_ROOT,
) {
  assertPathSegment("line", line)
  assertPathSegment("pathSdwt", pathSdwt)
  return pathRoot === SPIDER_DATA_PATH_TEMPLATES.selfEquipmentIndexRoot
    ? buildTeamErdPath({ line, sdwt: pathSdwt })
    : join(pathRoot, line, pathSdwt, "df_path.parquet")
}

export function resolveTeamErdProjection(schemaColumns) {
  const availableColumns = new Set(schemaColumns)
  return TEAM_ERD_COLUMNS.filter((column) => (
    !["status", "reason"].includes(column) || availableColumns.has(column)
  ))
}

export async function readTeamErdRows({ line, pathSdwt }) {
  const filePath = resolveTeamErdPath({ line, pathSdwt })
  const fileStat = statSync(filePath)
  const cached = getLruEntry(parquetCache, filePath)
  if (cached?.mtimeMs === fileStat.mtimeMs && cached?.size === fileStat.size) {
    return { filePath, rows: cached.rows }
  }

  const file = await asyncBufferFromFile(filePath)
  const metadata = await parquetMetadataAsync(file)
  const schemaColumns = parquetSchema(metadata).children.map((column) => column.element.name)
  const rows = (await parquetReadObjects({
    file,
    metadata,
    columns: resolveTeamErdProjection(schemaColumns),
    compressors,
  })).map((row) => Object.fromEntries(TEAM_ERD_COLUMNS.map((column) => [
    column,
    column === "file_path"
      ? normalizeSelfEquipmentFilePath(row[column])
      : normalizeTextValue(row[column]),
  ])))
  setLruEntry(
    parquetCache,
    filePath,
    { mtimeMs: fileStat.mtimeMs, size: fileStat.size, rows },
    PARQUET_CACHE_MAX_ENTRIES,
  )
  return { filePath, rows }
}

export async function readOptionalPassHistoryRecords(
  { lineId },
  {
    dbConnectionsEnabled = areDbConnectionsEnabled(),
    readRecords = listPassHistoryRecords,
  } = {},
) {
  if (!dbConnectionsEnabled) return []

  try {
    const records = await readRecords({ lineId })
    return Array.isArray(records) ? records : []
  } catch {
    return []
  }
}

export function scopeSelfEquipmentRows(rows, { line, pathSdwt, mapping }) {
  assertPathSegment("line", line)
  assertPathSegment("pathSdwt", pathSdwt)
  assertKnownMappingLineSdwt(mapping, { line, pathSdwt })

  const displaySdwt = normalizeTextValue(mapping.sdwt_mapping[pathSdwt] ?? pathSdwt)
  const allowedSdwts = new Set([normalizeTextValue(pathSdwt), displaySdwt])
  return rows
    .filter((row) => {
      const rowSdwt = normalizeTextValue(row.sdwt)
      return !rowSdwt || allowedSdwts.has(rowSdwt)
    })
    .map((row) => normalizeTeamErdRow(row, { line, pathSdwt, displaySdwt }))
}

export function isSelfEquipmentDataPathAllowed(rows, {
  dataDirectoryPath,
  eqp,
  latestDate,
  sensor,
  step,
  ver,
}) {
  const normalizedPath = normalizeSelfEquipmentFilePath(dataDirectoryPath)
  const normalizedEqp = normalizeSkipEqp(eqp)
  return rows.some((row) => (
    row.file_path === normalizedPath
    && normalizeSkipEqp(row.eqp) === normalizedEqp
    && (!latestDate || row.latest_date === latestDate)
    && row.sensor === sensor
    && row.step === step
    && row.ver === ver
  ))
}

export async function authorizeSelfEquipmentDataPath({
  dataDirectoryPath,
  eqp,
  latestDate,
  line,
  pathSdwt,
  sensor,
  step,
  ver,
}, {
  readRows = readTeamErdRows,
  readMapping = readLineMapping,
} = {}) {
  try {
    const [source, mapping] = await Promise.all([
      readRows({ line, pathSdwt }),
      readMapping(),
    ])
    const scopedRows = scopeSelfEquipmentRows(source.rows, { line, pathSdwt, mapping })
    return isSelfEquipmentDataPathAllowed(scopedRows, {
      dataDirectoryPath,
      eqp,
      latestDate,
      sensor,
      step,
      ver,
    })
  } catch {
    return false
  }
}

function uniqueCount(rows, column) {
  return new Set(rows.map((row) => row[column]).filter(Boolean)).size
}

function aggregateBy(rows, column, createRow) {
  const groups = new Map()

  rows.forEach((row) => {
    const value = row[column]
    if (!value) return
    const group = groups.get(value) ?? []
    group.push(row)
    groups.set(value, group)
  })

  return Array.from(groups, ([value, groupRows]) => createRow(value, groupRows))
}

function sortByRowCount(items, labelColumn) {
  return items.sort((left, right) => (
    right.rowCount - left.rowCount
    || left[labelColumn].localeCompare(right[labelColumn], "ko", { numeric: true })
  ))
}

function sortByLabel(items, labelColumn) {
  return items.sort((left, right) => (
    left[labelColumn].localeCompare(right[labelColumn], "ko", { numeric: true })
  ))
}

export function buildSelfEquipmentPayload(rows, filters) {
  const search = filters.filterSearch ?? {}
  const priorities = new Set(filters.priorities)
  const baseRows = rows.filter((row) => (
    row.line_rev === filters.line
    && (filters.includeAllSdwt || row.sdwt === filters.sdwt)
    && priorities.has(row.priority)
  ))
  const steps = sortByLabel(aggregateBy(baseRows, "recipe_id", (recipeId, recipeRows) => ({
    desc: recipeId,
    rowCount: recipeRows.length,
    equipmentCount: uniqueCount(recipeRows, "eqp"),
  })), "desc")
  const prcGroups = sortByLabel(aggregateBy(baseRows, "prc_group", (prcGroup, prcGroupRows) => ({
    prcGroup,
    rowCount: prcGroupRows.length,
    equipmentCount: uniqueCount(prcGroupRows, "eqp"),
  })), "prcGroup")
  const selectedPrcGroup = filters.prcGroup === "ALL" && prcGroups.length > 0
    ? "ALL"
    : prcGroups.some((item) => item.prcGroup === filters.prcGroup)
    ? filters.prcGroup
    : ""
  const selectedDesc = !selectedPrcGroup && steps.some((item) => item.desc === filters.desc)
    ? filters.desc
    : ""
  const stepRows = selectedPrcGroup === "ALL"
    ? baseRows.filter((row) => row.prc_group && matchesFilterSearch(row.prc_group, search.prcGroup))
    : selectedPrcGroup
    ? baseRows.filter((row) => row.prc_group === selectedPrcGroup)
    : selectedDesc
    ? baseRows.filter((row) => row.recipe_id === selectedDesc)
    : []
  const eqpChannels = sortByRowCount(aggregateBy(stepRows.map((row) => ({ row, eqpCh: eqpChannelOf(row) })), "eqpCh", (eqpCh, items) => ({
    eqpCh,
    rowCount: items.length,
  })), "eqpCh")
  const requestedEqpChKey = normalizeEqpChKey(filters.eqpCh)
  const selectedEqpCh = filters.eqpCh === ALL_EQP_CHANNELS && eqpChannels.length > 0
    ? ALL_EQP_CHANNELS
    : (requestedEqpChKey && eqpChannels.find((item) => normalizeEqpChKey(item.eqpCh) === requestedEqpChKey)?.eqpCh) || ""
  const eqpChannelRows = selectedEqpCh === ALL_EQP_CHANNELS
    ? stepRows.filter((row) => eqpChannelOf(row) && matchesFilterSearch(String(eqpChannelOf(row)).replace(/\.png$/i, ""), search.eqpCh))
    : selectedEqpCh
    ? stepRows.filter((row) => normalizeEqpChKey(eqpChannelOf(row)) === requestedEqpChKey)
    : []
  const sensors = sortByRowCount(aggregateBy(eqpChannelRows, "sensor", (sensor, sensorRows) => ({
    sensor,
    rowCount: sensorRows.length,
  })), "sensor")
  const selectedSensor = filters.sensor === ALL_SENSORS
    && sensors.length > 0
    ? ALL_SENSORS
    : sensors.some((item) => item.sensor === filters.sensor)
    ? filters.sensor
    : ""
  const sensorRows = selectedSensor === ALL_SENSORS
    ? eqpChannelRows.filter((row) => row.sensor && matchesFilterSearch(row.sensor, search.sensor))
    : selectedSensor
    ? eqpChannelRows.filter((row) => row.sensor === selectedSensor)
    : []
  const chSteps = sortByRowCount(aggregateBy(sensorRows, "step", (step, chStepRows) => ({
    step,
    rowCount: chStepRows.length,
    equipmentCount: uniqueCount(chStepRows, "eqp"),
  })), "step")
  const allChStepsSelected = filters.chStep === ALL_CH_STEPS && chSteps.length > 0
  const selectedChStep = allChStepsSelected
    ? ALL_CH_STEPS
    : selectedSensor !== ALL_SENSORS && chSteps.some((item) => item.step === filters.chStep)
    ? filters.chStep
    : ""
  const chartRows = selectedChStep === ALL_CH_STEPS
    ? sensorRows.filter((row) => row.step && matchesFilterSearch(String(row.step).split("@")[0], search.chStep))
    : selectedChStep
    ? sensorRows.filter((row) => row.step === selectedChStep)
    : []

  return {
    filters: {
      line: filters.line,
      pathSdwt: filters.pathSdwt,
      sdwt: filters.sdwt,
      priorities: filters.priorities,
      desc: selectedDesc,
      prcGroup: selectedPrcGroup,
      eqpCh: selectedEqpCh,
      sensor: selectedSensor,
      chStep: selectedChStep,
    },
    counts: {
      filteredRows: baseRows.length,
      chartRows: chartRows.length,
    },
    steps,
    prcGroups,
    eqpChannels,
    sensors,
    chSteps,
    rows: chartRows.map((row, index) => ({ ...row, id: `${index}-${row.file_path}` })),
  }
}

function readFilters(url) {
  return {
    filterSearch: readFilterSearchParams(url.searchParams),
    line: url.searchParams.get("line")?.trim() ?? "",
    pathSdwt: url.searchParams.get("pathSdwt")?.trim() ?? "",
    sdwt: url.searchParams.get("sdwt")?.trim() ?? "",
    priorities: url.searchParams.getAll("priority").map((value) => value.trim()).filter(Boolean),
    desc: url.searchParams.get("desc")?.trim() ?? "",
    prcGroup: url.searchParams.get("prcGroup")?.trim() ?? "",
    eqpCh: url.searchParams.get("eqpCh")?.trim() ?? "",
    sensor: url.searchParams.get("sensor")?.trim() ?? "",
    chStep: url.searchParams.get("chStep")?.trim() ?? "",
  }
}

export async function handleSelfEquipmentDataRequest(req, res, url) {
  if (req.method !== "GET") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" })
    return
  }

  try {
    const filters = readFilters(url)
    if (!filters.line || !filters.pathSdwt || !filters.sdwt) {
      sendJson(res, 400, { ok: false, error: "line, pathSdwt, and sdwt are required." })
      return
    }

    const dbConnectionsEnabled = areDbConnectionsEnabled()
    const [
      { filePath, rows: sourceRows },
      { rows: referenceRows },
      mapping,
      sensorExclusionConfig,
      passRecords,
    ] = await Promise.all([
      readTeamErdRows({ line: filters.line, pathSdwt: filters.pathSdwt }),
      readEqpReferenceRows().catch((error) => {
        error.dataSource = "eqp-reference"
        throw error
      }),
      readLineMapping(),
      readSensorExclusionConfig(),
      readOptionalPassHistoryRecords(
        { lineId: filters.line },
        { dbConnectionsEnabled },
      ),
    ])
    const joinedRows = joinTeamErdRowsWithEqpReference(sourceRows, referenceRows)
    const rows = scopeSelfEquipmentRows(joinedRows, { ...filters, mapping })
    const trustedSdwt = normalizeTextValue(mapping.sdwt_mapping[filters.pathSdwt] ?? filters.pathSdwt)
    const visibleRows = excludeRecentlySkippedRows(rows, passRecords)
    const sensorExclusion = excludeSensorRows(
      visibleRows,
      sensorExclusionConfig,
      "selfEquipment",
    )
    const payload = buildSelfEquipmentPayload(sensorExclusion.rows, {
      ...filters,
      sdwt: trustedSdwt,
    })
    sendJson(res, 200, {
      ...payload,
      counts: {
        ...payload.counts,
        excludedSkipRows: rows.length - visibleRows.length,
        excludedSensorRows: sensorExclusion.excludedCount,
      },
      sourcePath: filePath,
    })
  } catch (error) {
    if (error?.dataSource === "eqp-reference") {
      sendJson(res, 500, createSafeApiError({
        code: "EQP_REFERENCE_LOAD_FAILED",
        message: "Unable to load the eqp reference file. Check the file path and the eqp_id and prc_group columns.",
        scope: "self-equipment-eqp-reference",
      }))
      return
    }
    sendJson(res, 500, createSafeApiError({
      code: "SELF_EQUIPMENT_DATA_LOAD_FAILED",
      message: "Unable to load team ERD anomaly path data.",
      scope: "self-equipment-data",
    }))
  }
}

export function resolveErdDataFilePath(dataDirectoryPath) {
  const normalizedDirectoryPath = normalizeSelfEquipmentFilePath(dataDirectoryPath)
  const resolvedInputPath = resolve(normalizedDirectoryPath)
  const isPicPath = resolvedInputPath.startsWith(`${PIC_FILE_ROOT}/`)
  const isBackupPath = (
    resolvedInputPath === ERD_BACKUP_ROOT
    || resolvedInputPath.startsWith(`${ERD_BACKUP_ROOT}/`)
  )

  if (!isPicPath || isBackupPath) {
    throw new Error("This ERD data path is not allowed.")
  }

  const pathSegments = relative(PIC_FILE_ROOT, resolvedInputPath).split(sep)
  const latestDate = pathSegments.find((segment) => SELF_EQUIPMENT_DATE_PATTERN.test(segment)) ?? ""
  const filePath = /\.png$/i.test(resolvedInputPath)
    ? join(dirname(resolvedInputPath), "data.parquet")
    : resolvedInputPath.endsWith(`${sep}data.parquet`)
    ? resolvedInputPath
    : join(resolvedInputPath, "data.parquet")

  return {
    filePath,
    latestDate,
    sensor: "",
    chStep: "",
  }
}

export function resolveErdHistoryFilePath(dataFilePath, eqp) {
  assertPathSegment("eqp", normalizeEqp(eqp))
  return join(dirname(dataFilePath), `${normalizeEqp(eqp)}.parquet`)
}

const ERD_SCATTER_OPTIONAL_COLUMNS = Object.freeze([
  "eqp_id",
  "disp_name",
  "wafer_id",
  "root_lot_id",
])

export function resolveErdScatterProjection(schemaColumns, {
  sensor,
  chStep,
  identity = false,
}) {
  const availableColumns = new Set(schemaColumns)
  if (!availableColumns.has("act_time")) {
    throw new Error("The ERD scatter data does not contain an act_time column.")
  }

  const axisColumn = [`${sensor}_${chStep}`, `${sensor}*${chStep}`]
    .find((column) => availableColumns.has(column))
  if (!axisColumn) {
    throw new Error("The ERD scatter data does not contain a sensor/ch_step column.")
  }

  if (identity && !availableColumns.has("eqp_cb")) {
    throw new Error("The ERD identity data does not contain an eqp_cb column.")
  }
  const equipmentColumn = availableColumns.has("eqp")
    ? "eqp"
    : !identity && availableColumns.has("eqp_cb")
    ? "eqp_cb"
    : ""
  if (!identity && !equipmentColumn) {
    throw new Error("The ERD scatter data does not contain an EQP identifier column.")
  }

  const columns = Array.from(new Set([
    "act_time",
    ...(availableColumns.has("ver") ? ["ver"] : []),
    equipmentColumn,
    ...(identity ? ["eqp_cb"] : []),
    ...ERD_SCATTER_OPTIONAL_COLUMNS.filter((column) => availableColumns.has(column)),
    axisColumn,
  ].filter(Boolean)))

  return { axisColumn, equipmentColumn, columns }
}

async function readErdScatterRows(filePath, { sensor, chStep, identity = false }) {
  const fileStat = statSync(filePath)
  const cacheKey = `${filePath}\u0000${sensor}\u0000${chStep}\u0000${identity ? "identity" : "scatter"}`
  const cached = getLruEntry(erdScatterCache, cacheKey)

  if (cached?.mtimeMs === fileStat.mtimeMs && cached?.size === fileStat.size) {
    return cached.result
  }

  if (erdScatterPending.has(cacheKey)) return erdScatterPending.get(cacheKey)

  const readPromise = (async () => {
    const file = await asyncBufferFromFile(filePath)
    const metadata = await parquetMetadataAsync(file)
    const schemaColumns = parquetSchema(metadata).children.map((column) => column.element.name)
    const projection = resolveErdScatterProjection(schemaColumns, { sensor, chStep, identity })
    const rows = await parquetReadObjects({
      file,
      metadata,
      columns: projection.columns,
      compressors,
    })
    const result = { ...projection, rows }
    setLruEntry(
      erdScatterCache,
      cacheKey,
      { mtimeMs: fileStat.mtimeMs, size: fileStat.size, result },
      ERD_SCATTER_CACHE_MAX_ENTRIES,
    )
    return result
  })()
  erdScatterPending.set(cacheKey, readPromise)

  try {
    return await readPromise
  } finally {
    erdScatterPending.delete(cacheKey)
  }
}

async function readErdHistoryRows(filePath) {
  const fileStat = statSync(filePath)
  const cached = getLruEntry(erdHistoryCache, filePath)

  if (cached?.mtimeMs === fileStat.mtimeMs && cached?.size === fileStat.size) {
    return cached.rows
  }

  if (erdHistoryPending.has(filePath)) return erdHistoryPending.get(filePath)

  const readPromise = (async () => {
    const file = await asyncBufferFromFile(filePath)
    const columns = ["date", "ctttm_url", "work_type", "desc"]
    const rows = await parquetReadObjects({ file, columns, compressors })
    setLruEntry(
      erdHistoryCache,
      filePath,
      { mtimeMs: fileStat.mtimeMs, size: fileStat.size, rows },
      ERD_HISTORY_CACHE_MAX_ENTRIES,
    )
    return rows
  })()
  erdHistoryPending.set(filePath, readPromise)

  try {
    return await readPromise
  } finally {
    erdHistoryPending.delete(filePath)
  }
}

function normalizeText(value) {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return value.toISOString().replace("T", " ").replace("Z", "")
  return String(value)
}

function normalizeEqp(value) {
  return normalizeText(value).trim().replace(/\.png$/i, "")
}

function normalizeNumber(value) {
  if (value === null || value === undefined || value === "") return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function parseDateTimeMs(value) {
  const text = normalizeText(value).trim()
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?)?/)
  if (!match) return null

  const [, year, month, day, hour = "0", minute = "0", second = "0", fraction = ""] = match
  const millisecond = Number(fraction.slice(0, 3).padEnd(3, "0"))
  return Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    millisecond,
  )
}

function sampleEvenly(points, limit) {
  if (points.length <= limit) return points
  if (limit <= 1) return [points.at(-1)]
  const sampled = [points[0]]
  const interval = (points.length - 1) / (limit - 1)
  for (let index = 1; index < limit - 1; index += 1) {
    sampled.push(points[Math.round(index * interval)])
  }
  sampled.push(points.at(-1))
  return sampled
}

export function selectErdRowsByVersion(rows, requestedVer) {
  const normalizedRequestedVer = normalizeText(requestedVer).normalize("NFKC").trim().toUpperCase()
  const dataVersions = Array.from(new Set(
    rows
      .map((row) => normalizeText(row.ver).normalize("NFKC").trim())
      .filter(Boolean),
  ))
  const dataVersionKeys = new Set(dataVersions.map((value) => value.toUpperCase()))
  if (!normalizedRequestedVer) {
    return { rows, dataVersions, versionMatch: "not-requested" }
  }

  const exactRows = rows.filter((row) => (
    normalizeText(row.ver).normalize("NFKC").trim().toUpperCase() === normalizedRequestedVer
  ))
  if (exactRows.length) {
    return { rows: exactRows, dataVersions, versionMatch: "exact" }
  }

  if (dataVersionKeys.size <= 1) {
    return { rows, dataVersions, versionMatch: "file-scoped" }
  }

  return { rows: [], dataVersions, versionMatch: "mismatch" }
}

export function buildErdScatterPayload(rows, {
  eqp,
  ver,
  axisColumn,
  equipmentColumn = "eqp",
  filePath,
  latestDate,
  historyPath = "",
  historyRows = [],
  historyError = "",
}) {
  const normalizedEqp = normalizeEqp(eqp)
  const normalizedVer = normalizeText(ver).trim()
  const versionSelection = selectErdRowsByVersion(rows, normalizedVer)
  const latestDateMs = parseDateTimeMs(latestDate)
  const chartPoints = versionSelection.rows.flatMap((row) => {
    if (normalizeEqp(row[equipmentColumn]) !== normalizedEqp) return []
    const actTime = normalizeText(row.act_time)
    const actTimeMs = parseDateTimeMs(actTime)
    const value = normalizeNumber(row[axisColumn])
    if (!actTime || actTimeMs === null || value === null) return []

    return [{
      actTime,
      actTimeMs,
      value,
      ver: normalizeText(row.ver).trim(),
      eqpId: normalizeText(row.eqp_id),
      dispName: normalizeText(row.disp_name),
      waferId: normalizeText(row.wafer_id),
      rootLotId: normalizeText(row.root_lot_id),
    }]
  }).sort((left, right) => left.actTimeMs - right.actTimeMs)
  const mostRecentActTimeMs = chartPoints.at(-1)?.actTimeMs ?? null
  const recentThresholdMs = mostRecentActTimeMs === null
    ? null
    : mostRecentActTimeMs - 26 * 60 * 60 * 1000
  const points = chartPoints.map((point) => ({
    ...point,
    isRecent: recentThresholdMs !== null && point.actTimeMs >= recentThresholdMs,
  }))
  const changeHistory = historyRows.flatMap((row) => {
    const date = normalizeText(row.date)
    const dateMs = parseDateTimeMs(date)
    if (!date || dateMs === null) return []

    return [{
      date,
      dateMs,
      ctttmUrl: normalizeText(row.ctttm_url),
      workType: normalizeText(row.work_type),
      description: normalizeText(row.desc),
    }]
  }).sort((left, right) => left.dateMs - right.dateMs)

  return {
    eqp: normalizedEqp,
    ver: normalizedVer,
    dataVersions: versionSelection.dataVersions,
    versionMatch: versionSelection.versionMatch,
    latestDate,
    axisColumn,
    sourcePath: filePath,
    historyPath,
    historyError,
    latestDateMs,
    mostRecentActTimeMs,
    recentThresholdMs,
    pointCount: points.length,
    points,
    changeHistory,
  }
}

export function buildErdIdentityPayload(rows, {
  eqp,
  ver,
  axisColumn,
  equipmentColumn = "eqp",
  filePath,
  windowDays = 0,
}) {
  const normalizedEqp = normalizeEqp(eqp)
  const normalizedVer = normalizeText(ver).trim()
  const versionSelection = selectErdRowsByVersion(rows, normalizedVer)
  const normalizedWindowDays = Number.isInteger(windowDays) && windowDays > 0 ? windowDays : 0
  const validPoints = versionSelection.rows.flatMap((row) => {
    if (equipmentColumn && normalizeEqp(row[equipmentColumn]) !== normalizedEqp) return []
    const eqpCb = normalizeEqp(row.eqp_cb)
    const actTime = normalizeText(row.act_time)
    const actTimeMs = parseDateTimeMs(actTime)
    const value = normalizeNumber(row[axisColumn])
    if (!eqpCb || !actTime || actTimeMs === null || value === null) return []

    return [{
      eqpCb,
      actTime,
      actTimeMs,
      value,
      ver: normalizeText(row.ver).trim(),
      eqpId: normalizeText(row.eqp_id),
      dispName: normalizeText(row.disp_name),
      waferId: normalizeText(row.wafer_id),
      rootLotId: normalizeText(row.root_lot_id),
    }]
  })
  const mostRecentActTimeMs = validPoints.reduce(
    (latest, point) => Math.max(latest, point.actTimeMs),
    Number.NEGATIVE_INFINITY,
  )
  const windowStartMs = normalizedWindowDays && Number.isFinite(mostRecentActTimeMs)
    ? mostRecentActTimeMs - normalizedWindowDays * 24 * 60 * 60 * 1000
    : null
  const groups = new Map()

  validPoints.forEach(({ eqpCb, ...point }) => {
    if (windowStartMs !== null && point.actTimeMs < windowStartMs) return
    const points = groups.get(eqpCb) ?? []
    points.push(point)
    groups.set(eqpCb, points)
  })

  const sourceGroups = Array.from(groups, ([eqpCb, points]) => ({
    eqpCb,
    isSelected: eqpCb === normalizedEqp,
    pointCount: points.length,
    points: points.sort((left, right) => left.actTimeMs - right.actTimeMs),
  })).sort((left, right) => (
    Number(right.isSelected) - Number(left.isSelected)
    || left.eqpCb.localeCompare(right.eqpCb, "ko", { numeric: true })
  ))
  const sourcePointCount = sourceGroups.reduce((total, group) => total + group.pointCount, 0)
  const otherGroupLimit = Math.max(12, Math.floor(2400 / Math.max(sourceGroups.length, 1)))
  const eqpGroups = normalizedWindowDays
    ? sourceGroups.map((group) => {
        const points = sampleEvenly(group.points, group.isSelected ? 800 : otherGroupLimit)
        return { ...group, sourcePointCount: group.pointCount, pointCount: points.length, points }
      })
    : sourceGroups

  return {
    eqp: normalizedEqp,
    ver: normalizedVer,
    dataVersions: versionSelection.dataVersions,
    versionMatch: versionSelection.versionMatch,
    axisColumn,
    sourcePath: filePath,
    windowDays: normalizedWindowDays,
    windowStartMs,
    mostRecentActTimeMs: Number.isFinite(mostRecentActTimeMs) ? mostRecentActTimeMs : null,
    groupCount: eqpGroups.length,
    sourcePointCount,
    pointCount: eqpGroups.reduce((total, group) => total + group.pointCount, 0),
    groups: eqpGroups,
  }
}

export async function handleErdScatterDataRequest(req, res, url, {
  authorizeDataPath = authorizeSelfEquipmentDataPath,
  readScatterData = readErdScatterRows,
  readHistoryData = readErdHistoryRows,
} = {}) {
  if (req.method !== "GET") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" })
    return
  }

  try {
    const imagePath = url.searchParams.get("path")?.trim() ?? ""
    const eqp = url.searchParams.get("eqp")?.trim() ?? ""
    const mode = url.searchParams.get("mode")?.trim() ?? "scatter"
    if (!imagePath || !eqp) {
      sendJson(res, 400, { ok: false, error: "path and eqp are required." })
      return
    }

    const requestedSensor = url.searchParams.get("sensor")?.trim() ?? ""
    const requestedChStep = url.searchParams.get("chStep")?.trim() ?? ""
    const requestedVer = url.searchParams.get("ver")?.trim() ?? ""
    const requestedLatestDate = url.searchParams.get("latestDate")?.trim() ?? ""
    const requestedLine = url.searchParams.get("line")?.trim() ?? ""
    const requestedPathSdwt = url.searchParams.get("pathSdwt")?.trim() ?? ""
    const requestedDays = url.searchParams.get("days")?.trim() ?? ""
    const isSkipList = requestedPathSdwt === SELF_SKIP_LIST_PATH_SDWT
    const {
      filePath,
      latestDate: pathLatestDate,
      sensor: pathSensor,
      chStep: pathChStep,
    } = resolveErdDataFilePath(imagePath)
    if (requestedLatestDate && !SELF_EQUIPMENT_DATE_PATTERN.test(requestedLatestDate)) {
      sendJson(res, 400, { ok: false, error: "latestDate has an invalid format." })
      return
    }
    if (!isSkipList && (!requestedLine || !requestedPathSdwt || !requestedSensor || !requestedChStep || !requestedVer)) {
      sendJson(res, 400, { ok: false, error: "line, pathSdwt, sensor, chStep, and ver are required." })
      return
    }
    const authorized = isSkipList
      ? isDirectSkipListErdPathAllowed(imagePath)
      : await authorizeDataPath({
          dataDirectoryPath: imagePath,
          eqp,
          latestDate: requestedLatestDate,
          line: requestedLine,
          pathSdwt: requestedPathSdwt,
          sensor: requestedSensor,
          step: requestedChStep,
          ver: requestedVer,
        })
    if (!authorized) {
      sendJson(res, 403, { ok: false, error: "This equipment data path is not allowed." })
      return
    }
    const latestDate = requestedLatestDate || pathLatestDate
    const sensor = requestedSensor || pathSensor
    const chStep = requestedChStep || pathChStep
    assertPathSegment("sensor", sensor)
    assertPathSegment("chStep", chStep)
    assertPathSegment("eqp", normalizeEqp(eqp))
    if (mode === "identity") {
      const windowDays = requestedDays ? Number(requestedDays) : 0
      if (!Number.isInteger(windowDays) || windowDays < 0 || windowDays > 30) {
        sendJson(res, 400, { ok: false, error: "The similarity chart period must be an integer from 0 to 30 days." })
        return
      }
      const source = await readScatterData(filePath, { sensor, chStep, identity: true })
      sendJson(res, 200, buildErdIdentityPayload(source.rows, {
        eqp,
        ver: isSkipList ? "" : requestedVer,
        axisColumn: source.axisColumn,
        equipmentColumn: source.equipmentColumn,
        filePath,
        windowDays,
      }))
      return
    }
    const source = await readScatterData(filePath, { sensor, chStep })
    const historyPath = resolveErdHistoryFilePath(filePath, eqp)
    let historyRows = []
    let historyError = ""
    try {
      historyRows = await readHistoryData(historyPath)
    } catch {
      historyError = "Unable to load change history."
    }
    sendJson(res, 200, buildErdScatterPayload(source.rows, {
      eqp,
      ver: isSkipList ? "" : requestedVer,
      axisColumn: source.axisColumn,
      equipmentColumn: source.equipmentColumn,
      filePath,
      latestDate,
      historyPath,
      historyRows,
      historyError,
    }))
  } catch {
    sendJson(res, 500, createSafeApiError({
      code: "ERD_SCATTER_LOAD_FAILED",
      message: "Unable to load ERD anomaly data.",
      scope: "erd-scatter",
    }))
  }
}

export function handleErdFileRequest(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" })
    return
  }

  const requestedPath = url.searchParams.get("path") ?? ""
  const filePath = resolve(requestedPath)
  const extension = filePath.slice(filePath.lastIndexOf(".")).toLowerCase()

  if (!filePath.startsWith(`${ERD_FILE_ROOT}/`) || !imageMimeTypes[extension]) {
    sendJson(res, 403, { ok: false, error: "This ERD image path is not allowed." })
    return
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    sendJson(res, 404, { ok: false, error: "The ERD image file does not exist." })
    return
  }

  res.writeHead(200, {
    "Content-Type": imageMimeTypes[extension],
    "Cache-Control": "no-cache",
  })

  if (req.method === "HEAD") {
    res.end()
    return
  }

  createReadStream(filePath).pipe(res)
}
