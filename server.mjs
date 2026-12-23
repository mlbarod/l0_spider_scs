import { spawnSync } from "node:child_process"
import { createReadStream, existsSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, normalize } from "node:path"
import { fileURLToPath, URL } from "node:url"
import { createServer as createViteServer } from "vite"

import { blockDisabledDataRequest } from "./server/dataConnections.mjs"
import {
  handleDashboardDataRequest,
  handleDashboardLatestDateRequest,
} from "./server/dashboardData.mjs"
import { handleDashboardStatsRequest } from "./server/dashboardStats.mjs"
import { handleMyEqpRegistrationRequest } from "./server/myEqpRegistration.mjs"
import { handleMyEqpReferenceRequest } from "./server/myEqpReference.mjs"
import { handleMyEqpEquipmentDataRequest } from "./server/myEqpEquipmentData.mjs"
import { handleCurrentUserRequest } from "./server/currentUser.mjs"
import { handleClickedCategoryHistoryRequest } from "./server/clickedCategoryHistory.mjs"
import {
  handleCommonAnomalyDataRequest,
  handleCommonAnomalyImageRequest,
  handleCommonAnomalyScatterRequest,
} from "./server/commonAnomalyData.mjs"
import { handleHitHistoryRequest } from "./server/hitHistory.mjs"
import { handleHistoryBoardRequest } from "./server/historyBoard.mjs"
import { handleVoeRequest } from "./server/voeBoard.mjs"
import {
  handleCommonalityDataRequest,
  handleCommonalityImageRequest,
} from "./server/commonalityData.mjs"
import {
  handleCommonCommonalityDataRequest,
  handleCommonCommonalityImageRequest,
} from "./server/commonCommonalityData.mjs"
import { handleLatestCommonalityPathRequest } from "./server/latestCommonalityPath.mjs"
import { handleMappingConfigRequest } from "./server/mappingConfig.mjs"
import { handleDefectDatesRequest, handleDefectFiltersRequest, handleDefectFileRequest, handleDefectMapRequest } from "./server/defectSpiderData.mjs"
import { handleDefectClusterPcRequest } from "./server/defectClusterPc.mjs"
import { handleDefectClickHistoryRequest } from "./server/defectClickHistory.mjs"
import { handleMailingRegistrationRequest } from "./server/mailingRegistration.mjs"
import { handlePassHistoryRequest } from "./server/passHistory.mjs"
import {
  handleErdFileRequest,
  handleErdScatterDataRequest,
  handleSelfEquipmentDataRequest,
} from "./server/selfEquipmentData.mjs"

const rootDir = fileURLToPath(new URL(".", import.meta.url))
const distDir = join(rootDir, "dist")
const port = Number(process.env.PORT ?? 5173)
const host = process.env.HOST ?? "0.0.0.0"
const buildOnStart = process.env.BUILD_ON_START !== "0"
const liveReload = process.env.LIVE_RELOAD !== "0"

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  res.end(JSON.stringify(payload))
}

function buildClient() {
  if (!buildOnStart) return

  console.log("Building L0 Spider client before starting server...")
  const result = spawnSync("npm", ["run", "build"], {
    cwd: rootDir,
    stdio: "inherit",
    env: { ...process.env, BUILD_ON_START: "0" },
  })

  if (result.status !== 0) {
    throw new Error(`client build failed with code ${result.status}`)
  }
}

async function assertDistExists() {
  const indexPath = join(distDir, "index.html")
  if (!existsSync(indexPath)) {
    throw new Error("dist/index.html is missing. Run npm run build before starting the server.")
  }

  await readFile(indexPath, "utf8")
}

function resolveStaticPath(pathname) {
  const requestedPath = decodeURIComponent(pathname)
  const normalizedPath = normalize(requestedPath).replace(/^(\.\.[/\\])+/, "")
  const filePath = join(distDir, normalizedPath)

  if (!filePath.startsWith(distDir)) {
    return { forbidden: true, filePath }
  }

  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    return { filePath: join(distDir, "index.html") }
  }

  return { filePath }
}

async function serveStatic(req, res) {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`)
  const { forbidden, filePath } = resolveStaticPath(url.pathname)

  if (forbidden) {
    res.writeHead(403)
    res.end("Forbidden")
    return
  }

  if (!existsSync(filePath)) {
    sendJson(res, 500, { ok: false, error: "dist/index.html is missing. Run npm run build first." })
    return
  }

  const extension = extname(filePath)
  const contentType = mimeTypes[extension] ?? "application/octet-stream"
  const cacheControl = extension === ".html" ? "no-cache" : "public, max-age=31536000, immutable"

  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
  })
  createReadStream(filePath).pipe(res)
}

const server = createServer((req, res) => {
  if (blockDisabledDataRequest(req, res)) return

  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`)

  if (url.pathname === "/api/dashboard-data") {
    handleDashboardDataRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/dashboard-stats") {
    handleDashboardStatsRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/dashboard-latest-date") {
    handleDashboardLatestDateRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/my-eqp-registration") {
    handleMyEqpRegistrationRequest(req, res, url)
    return
  }
  if (url.pathname === "/api/my-eqp-reference") {
    handleMyEqpReferenceRequest(req, res)
    return
  }
  if (url.pathname === "/api/my-eqp-equipment-data") {
    handleMyEqpEquipmentDataRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/current-user") {
    handleCurrentUserRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/hit-history") {
    handleHitHistoryRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/history-board" || url.pathname.startsWith("/api/history-board/")) {
    handleHistoryBoardRequest(req, res).catch(() => {
      sendJson(res, 500, { ok: false, error: "Unable to process the board request." })
    })
    return
  }

  if (url.pathname === "/api/voe" || url.pathname.startsWith("/api/voe/")) {
    void handleVoeRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/clicked-category-history") {
    handleClickedCategoryHistoryRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/latest-commonality-path") {
    handleLatestCommonalityPathRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/commonality-data") {
    handleCommonalityDataRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/common-commonality-data") {
    handleCommonCommonalityDataRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/common-anomaly-data") {
    handleCommonAnomalyDataRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/common-anomaly-scatter-data") {
    handleCommonAnomalyScatterRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/common-anomaly-image") {
    handleCommonAnomalyImageRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/commonality-image") {
    handleCommonalityImageRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/common-commonality-image") {
    handleCommonCommonalityImageRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/pass-history") {
    handlePassHistoryRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/defect-file") {
    handleDefectFileRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/defect-map") {
    handleDefectMapRequest(req, res, url)
    return
  }

  if (url.pathname.startsWith("/api/defect-spider/cluster-pc/")) {
    handleDefectClusterPcRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/defect-spider/click-history") {
    handleDefectClickHistoryRequest(req, res)
    return
  }

  if (url.pathname === "/api/defect-dates") {
    handleDefectDatesRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/defect-filters") {
    handleDefectFiltersRequest(req, res, url)
    return
  }

  if (url.pathname === "/api/mapping-config") {
    handleMappingConfigRequest(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/mailing-registration") {
    handleMailingRegistrationRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/self-equipment-data") {
    handleSelfEquipmentDataRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/erd-scatter-data") {
    handleErdScatterDataRequest(req, res, url).catch((error) => {
      sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  if (url.pathname === "/api/erd-file") {
    handleErdFileRequest(req, res, url)
    return
  }

  if (liveReload) {
    viteServer.middlewares(req, res, (error) => {
      if (error) sendJson(res, 500, { ok: false, error: error.message })
    })
    return
  }

  serveStatic(req, res).catch((error) => {
    sendJson(res, 500, { ok: false, error: error.message })
  })
})

let viteServer

if (liveReload) {
  viteServer = await createViteServer({
    root: rootDir,
    server: {
      middlewareMode: true,
      hmr: { server },
    },
    appType: "spa",
  })
} else {
  buildClient()
  await assertDistExists()
}

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Use a different port, for example PORT=5174 node server.mjs.`)
    process.exit(1)
  }

  console.error(error)
  process.exit(1)
})

server.listen(port, host, () => {
  const mode = liveReload ? "live reload" : "static dist"
  console.log(`L0 Spider server listening on http://${host}:${port} (${mode})`)
})
