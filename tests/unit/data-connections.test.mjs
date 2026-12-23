import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  areDashboardDataConnectionsEnabled,
  areCommonAnomalyDataConnectionsEnabled,
  areCommonalityDataConnectionsEnabled,
  areDataConnectionsEnabled,
  areDbConnectionsEnabled,
  areSelfEquipmentDataConnectionsEnabled,
  blockDisabledDataRequest,
  getDataConnectionCapabilities,
  isDbInfoReadable,
  resolveDbInfoPath,
} from "../../server/dataConnections.mjs"

function createResponse() {
  return {
    statusCode: null,
    headers: null,
    body: "",
    writeHead(statusCode, headers) {
      this.statusCode = statusCode
      this.headers = headers
    },
    end(body = "") {
      this.body = body
    },
  }
}

test("SCS 데이터 연결은 명시적으로 1을 설정하기 전까지 비활성화된다", () => {
  assert.equal(areDataConnectionsEnabled({}), false)
  assert.equal(areDataConnectionsEnabled({ SCS_DATA_CONNECTIONS_ENABLED: "0" }), false)
  assert.equal(areDataConnectionsEnabled({ SCS_DATA_CONNECTIONS_ENABLED: "true" }), false)
  assert.equal(areDataConnectionsEnabled({ SCS_DATA_CONNECTIONS_ENABLED: "1" }), true)
})

test("자설비 파일 연결은 기본 활성화되고 명시적인 비-1 값으로 차단할 수 있다", () => {
  assert.equal(areSelfEquipmentDataConnectionsEnabled({}), true)
  assert.equal(areSelfEquipmentDataConnectionsEnabled({ SCS_SELF_EQUIPMENT_DATA_ENABLED: "0" }), false)
  assert.equal(areSelfEquipmentDataConnectionsEnabled({ SCS_SELF_EQUIPMENT_DATA_ENABLED: "true" }), false)
  assert.equal(areSelfEquipmentDataConnectionsEnabled({ SCS_SELF_EQUIPMENT_DATA_ENABLED: "1" }), true)
})

test("Dashboard read는 기본 활성화되고 명시적인 비-1 값으로 차단할 수 있다", () => {
  assert.equal(areDashboardDataConnectionsEnabled({}), true)
  assert.equal(areDashboardDataConnectionsEnabled({ SCS_DASHBOARD_DATA_ENABLED: "0" }), false)
  assert.equal(areDashboardDataConnectionsEnabled({ SCS_DASHBOARD_DATA_ENABLED: "true" }), false)
  assert.equal(areDashboardDataConnectionsEnabled({ SCS_DASHBOARD_DATA_ENABLED: "1" }), true)
})

test("동일성 read는 기본 활성화되고 명시적인 비-1 값으로 차단할 수 있다", () => {
  assert.equal(areCommonalityDataConnectionsEnabled({}), true)
  assert.equal(areCommonalityDataConnectionsEnabled({ SCS_COMMONALITY_DATA_ENABLED: "0" }), false)
  assert.equal(areCommonalityDataConnectionsEnabled({ SCS_COMMONALITY_DATA_ENABLED: "true" }), false)
  assert.equal(areCommonalityDataConnectionsEnabled({ SCS_COMMONALITY_DATA_ENABLED: "1" }), true)
})

test("공통부 이상감지 read는 기본 활성화되고 명시적인 비-1 값으로 차단할 수 있다", () => {
  assert.equal(areCommonAnomalyDataConnectionsEnabled({}), true)
  assert.equal(areCommonAnomalyDataConnectionsEnabled({ SCS_COMMON_ANOMALY_DATA_ENABLED: "0" }), false)
  assert.equal(areCommonAnomalyDataConnectionsEnabled({ SCS_COMMON_ANOMALY_DATA_ENABLED: "true" }), false)
  assert.equal(areCommonAnomalyDataConnectionsEnabled({ SCS_COMMON_ANOMALY_DATA_ENABLED: "1" }), true)
})

test("DB 연결은 credential 파일이 읽기 가능할 때만 활성화된다", () => {
  assert.equal(resolveDbInfoPath({}), "/appdata/l0_spider_scs/db_info.pkl")
  assert.equal(resolveDbInfoPath({ DB_INFO_PATH: " /secure/db_info.pkl " }), "/secure/db_info.pkl")
  assert.equal(areDbConnectionsEnabled({}, () => false), false)
  assert.equal(areDbConnectionsEnabled({}, () => true), true)
  assert.equal(areDbConnectionsEnabled({ SCS_DB_CONNECTIONS_ENABLED: "0" }, () => true), false)
  assert.equal(areDbConnectionsEnabled({ SCS_DB_CONNECTIONS_ENABLED: "1" }, () => true), true)
})

test("모든 DB Python helper는 SCS 기본 credential 경로를 공유한다", () => {
  const helperNames = [
    "hit_history.py",
    "clicked_category_history.py",
    "pass_history.py",
    "mailing_registration.py",
  ]

  for (const helperName of helperNames) {
    const source = readFileSync(new URL(`../../scripts/${helperName}`, import.meta.url), "utf8")
    assert.match(
      source,
      /os\.environ\.get\("DB_INFO_PATH"\) or "\/appdata\/l0_spider_scs\/db_info\.pkl"/,
      helperName,
    )
  }
})

test("DB credential read 가능 여부는 파일 내용을 노출하지 않고 판정한다", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "l0-spider-db-info-"))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const credentialPath = join(directory, "db_info.pkl")
  await writeFile(credentialPath, "synthetic-placeholder", { mode: 0o600 })

  assert.equal(isDbInfoReadable(credentialPath), true)
  assert.equal(isDbInfoReadable(directory), false)
  assert.equal(isDbInfoReadable(join(directory, "missing.pkl")), false)
})

test("mapping capability는 자설비 file과 DB가 모두 준비된 경우 Self DB 작업을 연다", () => {
  assert.deepEqual(getDataConnectionCapabilities({}, () => false), {
    dbConnections: false,
    selfEquipmentFileRead: true,
    selfEquipmentDb: false,
  })
  assert.deepEqual(getDataConnectionCapabilities({ SCS_SELF_EQUIPMENT_DATA_ENABLED: "1" }, () => true), {
    dbConnections: true,
    selfEquipmentFileRead: true,
    selfEquipmentDb: true,
  })
  assert.deepEqual(getDataConnectionCapabilities({ SCS_DATA_CONNECTIONS_ENABLED: "1" }, () => true), {
    dbConnections: true,
    selfEquipmentFileRead: true,
    selfEquipmentDb: true,
  })
  assert.deepEqual(getDataConnectionCapabilities({ SCS_SELF_EQUIPMENT_DATA_ENABLED: "0" }, () => true), {
    dbConnections: true,
    selfEquipmentFileRead: false,
    selfEquipmentDb: false,
  })
})

test("비허용 API 요청은 handler 실행 전에 503으로 차단된다", () => {
  const response = createResponse()
  const logs = []
  const blocked = blockDisabledDataRequest(
    { method: "GET", url: "/api/common-commonality-data", headers: { host: "localhost" } },
    response,
    {},
    (message) => logs.push(message),
  )

  assert.equal(blocked, true)
  assert.equal(response.statusCode, 503)
  assert.equal(response.headers["Cache-Control"], "no-store")
  const payload = JSON.parse(response.body)
  assert.equal(payload.ok, false)
  assert.equal(payload.code, "DATA_CONNECTIONS_DISABLED")
  assert.equal(payload.error, "SCS ETCH SPIDER data connections are being prepared.")
  assert.match(payload.requestId, /^[0-9a-f-]{36}$/)
  assert.equal(logs.length, 1)
})

test("API root와 encoded separator도 같은 차단 경계로 처리한다", () => {
  for (const requestUrl of [
    "/api",
    "/api?check=1",
    "/api/",
    "/api//dashboard-data",
    "/api%2Fdashboard-data",
    "/api%5Cdashboard-data",
    "/safe/../api/common-commonality-data",
    "/safe/%2e%2e/api/common-commonality-data",
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method: "GET", url: requestUrl, headers: { host: "localhost" } },
      response,
      {},
      () => {},
    ), true, requestUrl)
    assert.equal(response.statusCode, 503, requestUrl)
  }
})

test("요청 Host가 비정상이어도 고정 origin으로 API 경계를 판정한다", () => {
  const response = createResponse()
  assert.equal(blockDisabledDataRequest(
    { method: "GET", url: "/api/current-user", headers: { host: "[invalid" } },
    response,
    {},
    () => {},
  ), true)
  assert.equal(response.statusCode, 503)
})

test("HEAD 요청은 동일한 503 header를 반환하되 body를 보내지 않는다", () => {
  const response = createResponse()
  assert.equal(blockDisabledDataRequest(
    { method: "HEAD", url: "/api/commonality-data", headers: { host: "localhost" } },
    response,
    {},
    () => {},
  ), true)
  assert.equal(response.statusCode, 503)
  assert.equal(response.body, "")
})

test("정적 UI 요청과 명시적으로 활성화한 API 요청은 기존 흐름으로 전달된다", () => {
  const staticResponse = createResponse()
  const enabledResponse = createResponse()

  assert.equal(blockDisabledDataRequest(
    { method: "GET", url: "/self-equipment", headers: { host: "localhost" } },
    staticResponse,
    {},
  ), false)
  assert.equal(blockDisabledDataRequest(
    { method: "GET", url: "/api/dashboard-data", headers: { host: "localhost" } },
    enabledResponse,
    { SCS_DATA_CONNECTIONS_ENABLED: "1" },
  ), false)
  assert.equal(staticResponse.statusCode, null)
  assert.equal(enabledResponse.statusCode, null)
})

test("기본 실행은 Dashboard, 자설비, 동일성과 공통부 이상감지 read API를 연다", () => {
  const environment = {}
  for (const [method, pathname] of [
    ["GET", "/api/dashboard-data"],
    ["HEAD", "/api/dashboard-data"],
    ["GET", "/api/dashboard-stats"],
    ["HEAD", "/api/dashboard-stats"],
    ["GET", "/api/dashboard-latest-date"],
    ["HEAD", "/api/dashboard-latest-date"],
    ["GET", "/api/mapping-config"],
    ["GET", "/api/self-equipment-data"],
    ["GET", "/api/my-eqp-reference"],
    ["HEAD", "/api/my-eqp-reference"],
    ["GET", "/api/erd-scatter-data"],
    ["GET", "/api/latest-commonality-path"],
    ["HEAD", "/api/latest-commonality-path"],
    ["GET", "/api/commonality-data"],
    ["GET", "/api/commonality-image"],
    ["HEAD", "/api/commonality-image"],
    ["GET", "/api/common-anomaly-data"],
    ["GET", "/api/common-anomaly-scatter-data"],
    ["GET", "/api/common-anomaly-image"],
    ["HEAD", "/api/common-anomaly-image"],
  ]) {
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      createResponse(),
      environment,
    ), false, pathname)
  }

  for (const [method, pathname] of [
    ["POST", "/api/dashboard-data"],
    ["POST", "/api/dashboard-stats"],
    ["POST", "/api/dashboard-latest-date"],
    ["GET", "/api/common-commonality-data"],
    ["HEAD", "/api/commonality-data"],
    ["POST", "/api/commonality-image"],
    ["HEAD", "/api/common-anomaly-data"],
    ["HEAD", "/api/common-anomaly-scatter-data"],
    ["POST", "/api/common-anomaly-image"],
    ["GET", "/api/erd-file"],
    ["GET", "/api%2Fself-equipment-data"],
    ["HEAD", "/api/self-equipment-data"],
    ["HEAD", "/api/erd-scatter-data"],
    ["POST", "/api/pass-history"],
    ["GET", "/api/hit-history"],
    ["POST", "/api/hit-history"],
    ["GET", "/api/history-board"],
    ["POST", "/api/history-board"],
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      response,
      environment,
      () => {},
    ), true, `${method} ${pathname}`)
    assert.equal(response.statusCode, 503)
  }
})

test("읽기 가능한 credential이 있으면 사용자·이력 API를 제한적으로 연다", () => {
  const environment = { DB_INFO_PATH: "/synthetic/db_info.pkl" }
  for (const [method, pathname] of [
    ["GET", "/api/my-eqp-equipment-data"],
    ["GET", "/api/my-eqp-registration"],
    ["POST", "/api/my-eqp-registration"],
    ["DELETE", "/api/my-eqp-registration"],
    ["GET", "/api/current-user"],
    ["POST", "/api/current-user"],
    ["GET", "/api/hit-history"],
    ["POST", "/api/hit-history"],
    ["POST", "/api/clicked-category-history"],
    ["GET", "/api/pass-history"],
    ["POST", "/api/pass-history"],
    ["DELETE", "/api/pass-history"],
    ["GET", "/api/history-board"],
    ["POST", "/api/history-board"],
    ["GET", `/api/history-board/${"a".repeat(64)}`],
    ["PATCH", `/api/history-board/${"a".repeat(64)}`],
    ["DELETE", `/api/history-board/${"a".repeat(64)}`],
    ["GET", `/api/history-board/${"a".repeat(64)}/image`],
    ["GET", "/api/voe/identity"],
    ["GET", "/api/voe"],
    ["PATCH", "/api/voe/notifications"],
    ["POST", "/api/voe/questions"],
    ["GET", "/api/voe/questions/1"],
    ["PATCH", "/api/voe/questions/1"],
    ["POST", "/api/voe/questions/1/messages"],
    ["PATCH", "/api/voe/questions/1/messages/2"],
  ]) {
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      createResponse(),
      environment,
      () => {},
      () => true,
    ), false, `${method} ${pathname}`)
  }

  for (const [method, pathname] of [
    ["DELETE", "/api/mailing-registration"],
    ["GET", "/api/common-commonality-data"],
    ["DELETE", "/api/voe/questions/1"],
    ["GET", "/api/voe/unknown"],
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      response,
      environment,
      () => {},
      () => true,
    ), true, `${method} ${pathname}`)
    assert.equal(response.statusCode, 503)
  }
})

test("이력 API가 차단돼도 history debug 로그를 남기지 않고 안전 오류만 기록한다", () => {
  const response = createResponse()
  const logs = []

  assert.equal(blockDisabledDataRequest(
    { method: "POST", url: "/api/hit-history", headers: { host: "localhost" } },
    response,
    { DB_INFO_PATH: "/synthetic/db_info.pkl" },
    (message) => logs.push(message),
    () => false,
  ), true)

  assert.equal(logs.length, 1)
  assert.match(logs[0], /^\[api-error\] scope=data-connections /)
  assert.doesNotMatch(logs[0], /history-db-blocked/)
  assert.doesNotMatch(logs.join("\n"), /synthetic|DB_INFO_PATH/)
})

test("이력 삭제 요청은 DB가 준비되면 권한 handler로 전달하고 DB 비활성·미준비 시 차단한다", () => {
  for (const [environment, readable, expectedBlocked] of [
    [{}, true, false],
    [{ SCS_DATA_CONNECTIONS_ENABLED: "0" }, true, false],
    [{ SCS_DB_CONNECTIONS_ENABLED: "1" }, true, false],
    [{ SCS_DB_CONNECTIONS_ENABLED: "0" }, true, true],
    [{}, false, true],
  ]) {
    const response = createResponse()
    const blocked = blockDisabledDataRequest(
      { method: "DELETE", url: "/api/hit-history", headers: { host: "localhost" } },
      response,
      { DB_INFO_PATH: "/synthetic/db_info.pkl", ...environment },
      () => {},
      () => readable,
    )
    assert.equal(blocked, expectedBlocked, JSON.stringify({ environment, readable }))
    assert.equal(response.statusCode, expectedBlocked ? 503 : null)
    if (expectedBlocked) assert.equal(JSON.parse(response.body).code, "DATA_CONNECTIONS_DISABLED")
  }
})

test("자설비 read API는 환경변수 0으로 명시적으로 차단할 수 있다", () => {
  for (const pathname of [
    "/api/self-equipment-data",
    "/api/my-eqp-reference",
    "/api/erd-scatter-data",
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method: "GET", url: pathname, headers: { host: "localhost" } },
      response,
      { SCS_SELF_EQUIPMENT_DATA_ENABLED: "0" },
      () => {},
    ), true, pathname)
    assert.equal(response.statusCode, 503, pathname)
  }
})

test("mapping read는 자설비 또는 공통부 이상감지 연결에 공유한다", () => {
  assert.equal(blockDisabledDataRequest(
    { method: "GET", url: "/api/mapping-config", headers: { host: "localhost" } },
    createResponse(),
    { SCS_SELF_EQUIPMENT_DATA_ENABLED: "0" },
  ), false)

  const response = createResponse()
  assert.equal(blockDisabledDataRequest(
    { method: "GET", url: "/api/mapping-config", headers: { host: "localhost" } },
    response,
    {
      SCS_SELF_EQUIPMENT_DATA_ENABLED: "0",
      SCS_COMMON_ANOMALY_DATA_ENABLED: "0",
    },
    () => {},
  ), true)
  assert.equal(response.statusCode, 503)
})

test("동일성 read API는 환경변수 0으로 명시적으로 차단할 수 있다", () => {
  for (const [method, pathname] of [
    ["GET", "/api/latest-commonality-path"],
    ["HEAD", "/api/latest-commonality-path"],
    ["GET", "/api/commonality-data"],
    ["GET", "/api/commonality-image"],
    ["HEAD", "/api/commonality-image"],
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      response,
      { SCS_COMMONALITY_DATA_ENABLED: "0" },
      () => {},
    ), true, pathname)
    assert.equal(response.statusCode, 503, pathname)
  }
})

test("공통부 이상감지 read API는 환경변수 0으로 명시적으로 차단할 수 있다", () => {
  for (const [method, pathname] of [
    ["GET", "/api/common-anomaly-data"],
    ["GET", "/api/common-anomaly-scatter-data"],
    ["GET", "/api/common-anomaly-image"],
    ["HEAD", "/api/common-anomaly-image"],
  ]) {
    const response = createResponse()
    assert.equal(blockDisabledDataRequest(
      { method, url: pathname, headers: { host: "localhost" } },
      response,
      { SCS_COMMON_ANOMALY_DATA_ENABLED: "0" },
      () => {},
    ), true, pathname)
    assert.equal(response.statusCode, 503, pathname)
  }
})

test("MY EQP 기준정보는 DB 상태와 무관하게 자설비 파일 연결 설정을 따른다", () => {
  for (const enabled of ["0", "1"]) {
    for (const method of ["GET", "HEAD"]) {
      for (const readable of [false, true]) {
        assert.equal(blockDisabledDataRequest(
          { method, url: "/api/my-eqp-reference" },
          createResponse(),
          { SCS_SELF_EQUIPMENT_DATA_ENABLED: enabled, SCS_DB_CONNECTIONS_ENABLED: "1" },
          () => {},
          () => readable,
        ), enabled === "0")
      }
    }
  }
})

test("data connections disabled still allows clustered PC file reads including history", () => {
  for (const pathname of ["/api/defect-spider/cluster-pc/catalog", "/api/defect-spider/cluster-pc/maps", "/api/defect-spider/cluster-pc/history", "/api/defect-spider/cluster-pc/daily", "/api/defect-dates"]) {
    const response = createResponse()
    const blocked = blockDisabledDataRequest({ method: "GET", url: `${pathname}?line=L`, headers: { host: "localhost" } }, response, {}, () => {})
    assert.equal(blocked, false, pathname)
  }
})

test("data connections disabled still allows defect anomaly wafer map reads", () => {
  const response = createResponse()
  const blocked = blockDisabledDataRequest({ method: "GET", url: "/api/defect-map?line=L", headers: { host: "localhost" } }, response, {}, () => {})
  assert.equal(blocked, false)
})
