import { existsSync, statSync } from "node:fs"

import {
  asyncBufferFromFile,
  parquetMetadataAsync,
  parquetReadObjects,
  parquetSchema,
} from "hyparquet"
import { compressors } from "hyparquet-compressors"

import { SPIDER_DATA_PATH_TEMPLATES } from "../src/config/spiderDataPaths.mjs"
import { getLruEntry, setLruEntry } from "./boundedCache.mjs"

// erdtsum_info 원본 컬럼 이름이다(2026-12-18 변경: main -> eqpid, sdwt_prod -> sdwt_code, prc_group -> eqp_prc_group).
export const EQP_REFERENCE_COLUMNS = Object.freeze([
  "line_no",
  "fdc_model",
  "eqpid",
  "disp_name",
  "sdwt_code",
  "eqp_prc_group",
])
// 읽은 행은 기존 이름(main, sdwt_prod, prc_group)으로 바꿔 돌려준다. 앱 안의 용도와 API 응답 필드는 그대로다.
export const EQP_REFERENCE_ROW_KEYS = Object.freeze({
  eqpid: "main",
  sdwt_code: "sdwt_prod",
  eqp_prc_group: "prc_group",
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

export function resolveEqpReferenceProjection(schemaColumns) {
  const availableColumns = new Set(schemaColumns)
  if (!availableColumns.has("eqpid") || !availableColumns.has("eqp_prc_group")) {
    throw new Error("The eqp reference data requires eqpid and eqp_prc_group columns.")
  }
  return {
    joinColumn: "eqpid",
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
