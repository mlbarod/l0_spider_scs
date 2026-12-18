export function normalizeMyEqpSdwt(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLocaleUpperCase("en-US")
}

// 설비 기준정보 eqp_ch와 이상감지 데이터 eqp("EQP01-CH1.png")를 맞추는 키: .png, 대소문자, 구분자(_, - 등)를 무시한다.
export function normalizeEqpChKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\.png$/i, "")
    .normalize("NFKC")
    .toLocaleUpperCase("en-US")
    .replace(/[^\p{L}\p{N}]/gu, "")
}

export function filterMyEqpReferenceRowsBySdwt(rows, sdwtValues) {
  const normalizedSdwts = new Set(
    sdwtValues.map(normalizeMyEqpSdwt).filter(Boolean),
  )
  if (!normalizedSdwts.size) return []

  return (Array.isArray(rows) ? rows : []).filter((row) => (
    normalizedSdwts.has(normalizeMyEqpSdwt(row?.sdwt_prod))
  ))
}
