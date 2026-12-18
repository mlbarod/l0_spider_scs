import { existsSync, statSync } from "node:fs"

import {
  asyncBufferFromFile,
  parquetMetadataAsync,
  parquetReadObjects,
  parquetSchema,
} from "hyparquet"
import { compressors } from "hyparquet-compressors"

import { SPIDER_DATA_PATH_TEMPLATES } from "../src/config/spiderDataPaths.mjs"
import { normalizeEqpChKey } from "../src/features/fdc-trend/utils/myEqpReferenceMatching.mjs"
import { getLruEntry, setLruEntry } from "./boundedCache.mjs"

// erdtsum_info 원본 컬럼 이름이다(2026-12-18 변경: main -> eqp_id, eqp_ch 추가). eqp_ch = 설비+챔버(예: EQP01-CH1).
export const EQP_REFERENCE_COLUMNS = Object.freeze([
  "line_no",
  "fdc_model",
  "eqp_id",
  "disp_name",
  "sdwt_prod",
  "prc_group",
  "eqp_ch",
])
// 읽은 행은 기존 이름(main)으로 바꿔 돌려준다. 앱 안의 용도와 API 응답 필드는 그대로다.
export const EQP_REFERENCE_ROW_KEYS = Object.freeze({
  eqp_id: "main",
})

const EQP_REFERENCE_PATH = process.env.SCS_EQP_REFERENCE_PATH
  ?? SPIDER_DATA_PATH_TEMPLATES.eqpReference
const EQP_REFERENCE_CACHE_MAX_ENTRIES = 2
const eqpReferenceCache = new Map()

function normalizeText(value) {
  return value === null || value === undefined ? "" : String(value).trim()
}

function buildSdwtEqpKey(sdwt, main) {
  return [sdwt, main].map(normalizeText).join("\u0000")
}

function getOnlyValue(values) {
  return values?.size === 1 ? values.values().next().value : ""
}

export function createEqpReferencePrcGroupResolver(referenceRows) {
  const groupsBySdwtEqp = new Map()
  const groupsByMain = new Map()
  const sdwtScopedMains = new Set()

  referenceRows.forEach((row) => {
    const sdwt = normalizeText(row.sdwt_prod)
    const main = normalizeText(row.main)
    const prcGroup = normalizeText(row.prc_group)
    if (!main || !prcGroup) return

    const mainGroups = groupsByMain.get(main) ?? new Set()
    mainGroups.add(prcGroup)
    groupsByMain.set(main, mainGroups)

    if (!sdwt) return
    sdwtScopedMains.add(main)
    const sdwtEqpKey = buildSdwtEqpKey(sdwt, main)
    const sdwtEqpGroups = groupsBySdwtEqp.get(sdwtEqpKey) ?? new Set()
    sdwtEqpGroups.add(prcGroup)
    groupsBySdwtEqp.set(sdwtEqpKey, sdwtEqpGroups)
  })

  return ({ sdwt, main }) => {
    const normalizedMain = normalizeText(main)
    const sdwtEqpGroups = groupsBySdwtEqp.get(buildSdwtEqpKey(sdwt, normalizedMain))
    if (sdwtEqpGroups) return getOnlyValue(sdwtEqpGroups)

    return sdwtScopedMains.has(normalizedMain) ? "" : getOnlyValue(groupsByMain.get(normalizedMain))
  }
}

// 이상감지 데이터 eqp(예: "EQP01-CH1.png")와 같은 eqp_ch(normalizeEqpChKey 기준)를 찾아 { eqpCh, prcGroup }을 돌려준다.
// SDWT + eqp_ch가 같은 행을 먼저 쓰고, 그 eqp_ch가 어느 SDWT에도 묶여 있지 않을 때만 eqp_ch만으로 찾는다(PRC Group resolver와 같은 규칙).
// prcGroup은 하나로 정해질 때만 값이 있다. 기준정보에 없는 eqp면 null(호출한 쪽이 eqp_id 기준으로 찾는다).
export function createEqpReferenceChannelResolver(referenceRows) {
  const bySdwtCh = new Map()
  const byCh = new Map()
  const sdwtScopedChs = new Set()
  const add = (map, key, row) => {
    const entry = map.get(key) ?? { labels: new Set(), groups: new Set() }
    entry.labels.add(row.eqpCh)
    entry.groups.add(row.prcGroup)
    map.set(key, entry)
  }

  referenceRows.forEach((source) => {
    const row = { eqpCh: normalizeText(source.eqp_ch), prcGroup: normalizeText(source.prc_group) }
    const key = normalizeEqpChKey(row.eqpCh)
    if (!key || !row.prcGroup) return
    add(byCh, key, row)
    const sdwt = normalizeText(source.sdwt_prod)
    if (!sdwt) return
    sdwtScopedChs.add(key)
    add(bySdwtCh, buildSdwtEqpKey(sdwt, key), row)
  })

  return ({ sdwt, eqp }) => {
    const key = normalizeEqpChKey(eqp)
    if (!key) return null
    const entry = bySdwtCh.get(buildSdwtEqpKey(sdwt, key)) ?? (sdwtScopedChs.has(key) ? null : byCh.get(key))
    if (!entry) return null
    return { eqpCh: [...entry.labels].sort()[0], prcGroup: getOnlyValue(entry.groups) }
  }
}

export function resolveEqpReferenceProjection(schemaColumns) {
  const availableColumns = new Set(schemaColumns)
  if (!availableColumns.has("eqp_id") || !availableColumns.has("prc_group")) {
    throw new Error("The eqp reference data requires eqp_id and prc_group columns.")
  }
  return {
    joinColumn: "eqp_id",
    columns: EQP_REFERENCE_COLUMNS.filter((column) => availableColumns.has(column)),
  }
}

export async function readEqpReferenceRows(filePath = EQP_REFERENCE_PATH) {
  const fallbackPath = filePath.endsWith(".parque") ? `${filePath}t` : ""
  const resolvedFilePath = existsSync(filePath)
    ? filePath
    : fallbackPath && existsSync(fallbackPath)
    ? fallbackPath
    : filePath
  const fileStat = statSync(resolvedFilePath)
  const cached = getLruEntry(eqpReferenceCache, resolvedFilePath)
  if (cached?.mtimeMs === fileStat.mtimeMs && cached?.size === fileStat.size) {
    return {
      filePath: resolvedFilePath,
      rows: cached.rows,
      joinColumn: cached.joinColumn,
    }
  }

  const file = await asyncBufferFromFile(resolvedFilePath)
  const metadata = await parquetMetadataAsync(file)
  const schemaColumns = parquetSchema(metadata).children.map((column) => column.element.name)
  const projection = resolveEqpReferenceProjection(schemaColumns)
  const rows = (await parquetReadObjects({
    file,
    columns: projection.columns,
    compressors,
  })).map((row) => Object.fromEntries(projection.columns.map((column) => [
    EQP_REFERENCE_ROW_KEYS[column] ?? column,
    normalizeText(row[column]),
  ])))
  setLruEntry(
    eqpReferenceCache,
    resolvedFilePath,
    {
      mtimeMs: fileStat.mtimeMs,
      size: fileStat.size,
      rows,
      joinColumn: projection.joinColumn,
    },
    EQP_REFERENCE_CACHE_MAX_ENTRIES,
  )
  return { filePath: resolvedFilePath, rows, joinColumn: projection.joinColumn }
}
