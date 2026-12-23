import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"
import process from "node:process"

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
import { handleMailingRegistrationRequest } from "./server/mailingRegistration.mjs"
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
import { handlePassHistoryRequest } from "./server/passHistory.mjs"
import {
  handleErdFileRequest,
  handleErdScatterDataRequest,
  handleSelfEquipmentDataRequest,
} from "./server/selfEquipmentData.mjs"

const STAGING_HOST = "stg.plane.samsungds.net"
const MEM_ETCH_COMMON_HOST = "mem-etch-spider-scs.samsungds.net"
const siteHost = process.env.VITE_SITE_URL
  ? process.env.VITE_SITE_URL.replace(/^https?:\/\//, "")
      .split("/")[0]
      .split(":")[0]
  : ""
const isStagingHost = siteHost === STAGING_HOST

function mappingConfigApi() {
  return {
    name: "l0-spider-mapping-config-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (blockDisabledDataRequest(req, res)) return

        const url = new URL(req.url ?? "/", "http://localhost")
        if (url.pathname === "/api/dashboard-data") {
          handleDashboardDataRequest(req, res)
          return
        }

        if (url.pathname === "/api/dashboard-stats") {
          handleDashboardStatsRequest(req, res)
          return
        }

        if (url.pathname === "/api/dashboard-latest-date") {
          handleDashboardLatestDateRequest(req, res)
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
          handleCurrentUserRequest(req, res)
          return
        }

        if (url.pathname === "/api/hit-history") {
          handleHitHistoryRequest(req, res)
          return
        }

        if (url.pathname === "/api/history-board" || url.pathname.startsWith("/api/history-board/")) {
          handleHistoryBoardRequest(req, res)
          return
        }

        if (url.pathname === "/api/voe" || url.pathname.startsWith("/api/voe/")) {
          void handleVoeRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/clicked-category-history") {
          handleClickedCategoryHistoryRequest(req, res)
          return
        }

        if (url.pathname === "/api/latest-commonality-path") {
          handleLatestCommonalityPathRequest(req, res)
          return
        }

        if (url.pathname === "/api/commonality-data") {
          handleCommonalityDataRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/common-commonality-data") {
          handleCommonCommonalityDataRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/common-anomaly-data") {
          handleCommonAnomalyDataRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/common-anomaly-scatter-data") {
          handleCommonAnomalyScatterRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/common-anomaly-image") {
          handleCommonAnomalyImageRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/commonality-image") {
          handleCommonalityImageRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/common-commonality-image") {
          handleCommonCommonalityImageRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/pass-history") {
          handlePassHistoryRequest(req, res, url)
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
          handleMappingConfigRequest(req, res)
          return
        }

        if (url.pathname === "/api/mailing-registration") {
          handleMailingRegistrationRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/self-equipment-data") {
          handleSelfEquipmentDataRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/erd-scatter-data") {
          handleErdScatterDataRequest(req, res, url)
          return
        }

        if (url.pathname === "/api/erd-file") {
          handleErdFileRequest(req, res, url)
          return
        }

        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), mappingConfigApi()],
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
      components: path.resolve(process.cwd(), "src/components"),
    },
  },
  server: {
    host: true,
    port: 3000,
    allowedHosts: [
      MEM_ETCH_COMMON_HOST,
      ...(isStagingHost ? [STAGING_HOST] : []),
    ],
    ...(isStagingHost
      ? {
          hmr: {
            host: STAGING_HOST,
            protocol: "wss",
            clientPort: 443,
          },
        }
      : {}),
  },
  preview: {
    allowedHosts: [MEM_ETCH_COMMON_HOST],
  },

})
