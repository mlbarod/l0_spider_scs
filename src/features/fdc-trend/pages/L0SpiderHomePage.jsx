import { useQuery } from "@tanstack/react-query"
import { Activity, ArrowRight, BookOpen, CalendarClock, ChartNoAxesCombined, History, Mail, MessageSquare, ScanSearch, Users } from "lucide-react"
import { Link } from "react-router-dom"

import { Badge } from "@/components/ui/badge"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { LanguageSwitcher } from "@/i18n"
import { cn } from "@/lib/utils"

import { fetchDashboardStats } from "../api/dashboardApi"
import { LineAnomalyDashboard } from "../components/LineAnomalyDashboard"
import { useAppPrefetch } from "../hooks/useAppPrefetch"

const spiderApps = [
  {
    icon: Activity,
    title: "Equipment-Level In-SPEC Anomaly Detection",
    subtitle: "Review anomaly trends by equipment using STEP and FDC sensors.",
    category: "FDC Trend",
    href: "/self-equipment",
    active: true,
    status: "Live",
  },
  {
    icon: ChartNoAxesCombined,
    title: "Similarity Anomaly Detection",
    subtitle: "Compare signal distributions under identical conditions to find anomalous patterns.",
    category: "Matching",
    href: "/matching-anomaly",
    active: true,
    status: "Live",
  },
  {
    icon: History,
    title: "Saved History Board",
    subtitle: "Review records added with each chart's Save History button.",
    category: "History",
    href: "/history",
    active: true,
    status: "Live",
  },
  {
    icon: Mail,
    title: "MY EQP Registration",
    subtitle: "Register MY EQP equipment for each user.",
    category: "Registration",
    href: "/registration",
    active: true,
    status: "Live",
  },
  {
    icon: MessageSquare,
    title: "VOE Board",
    subtitle: "Request a feature or submit an inquiry.",
    category: "VOE",
    href: "/voe",
    active: true,
    status: "Live",
  },
  {
    icon: BookOpen,
    title: "User Manual",
    subtitle: "Learn how to use SPIDER menus and features.",
    category: "Manual",
    href: "/manual",
    active: true,
    status: "Live",
  },
]

const spiderSuites = [
  {
    icon: ScanSearch,
    title: "Defect SPIDER",
    subtitle: "Explore anomalous patterns based on defect signals.",
    category: "Defect",
    dialog: "defect",
    active: true,
    status: "Live",
  },
  {
    icon: Activity,
    title: "L1 SPIDER",
    subtitle: "Track L1 equipment and process signals.",
    category: "L1",
    externalHref: "http://mem-etch-spider-scs.samsungds.net:32604",
    active: true,
    status: "Live",
  },
]

// Defect SPIDER card opens this app selection dialog.
const defectSpiderApps = [
  { title: "Chamber Anomaly Detection", href: "/defect-spider", badge: "List type" },
  { title: "Clustered PC Anomaly Detection", href: "/defect-spider/cluster-pc", badge: "Map type" },
]

function DefectSpiderDialog({ children }) {
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="w-[calc(100%-2rem)] sm:max-w-[680px]">
        <DialogHeader className="pr-6">
          <DialogTitle>Defect SPIDER</DialogTitle>
          <DialogDescription>Select an anomaly detection app.</DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto">
          <div className="grid grid-cols-[repeat(2,305px)] gap-3 py-2">
            {defectSpiderApps.map((item) => (
              <DialogClose key={item.href} asChild>
                <PrefetchLink
                  to={item.href}
                  className="group relative flex h-36 flex-col rounded-[18px] border border-[#e0e0e0] bg-white p-5 transition-all duration-300 hover:-translate-y-1 hover:border-[#0066cc] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066cc] focus-visible:ring-inset"
                >
                  <Badge className="absolute right-5 top-5 border border-[#0066cc]/20 bg-[#0066cc]/8 px-2.5 py-1 text-[11px] font-semibold text-[#0066cc]">
                    {item.badge}
                  </Badge>
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#d2d2d7]/55 text-[#1d1d1f] transition-colors duration-300 group-hover:bg-[#0066cc] group-hover:text-white">
                    <ScanSearch className="size-5" aria-hidden="true" />
                  </div>
                  <span className="mt-auto flex items-center justify-between gap-3 text-left text-sm font-semibold leading-tight tracking-[-0.23px] text-[#1d1d1f] transition-colors group-hover:text-[#0066cc]">
                    {item.title}
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#f5f5f7] text-[#0066cc] transition-colors group-hover:bg-[#0066cc] group-hover:text-white">
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </span>
                  </span>
                </PrefetchLink>
              </DialogClose>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PrefetchLink({ to, ...props }) {
  const prefetchHandlers = useAppPrefetch(to)
  return <Link to={to} {...props} {...prefetchHandlers} />
}

function SpiderAppCard({ app, animationIndex = 0 }) {
  const isOperating = app.status === "Live"
  const prefetchHandlers = useAppPrefetch(app.href)
  const animationStyle = {
    "--spider-app-enter-delay": `${animationIndex * 55}ms`,
  }
  const content = (
    <div
      className={cn(
        "relative flex h-full min-h-[220px] flex-col rounded-[18px] border p-6 transition-all duration-300 active:scale-[0.98]",
        "cursor-pointer hover:-translate-y-1",
        isOperating
          ? "border-[#e0e0e0] bg-white hover:border-[#0066cc]"
          : "border-[#e0e0e0] bg-[#fafafc] hover:border-[#b8b8bd]",
      )}
    >
      <Badge className={cn(
        "absolute right-5 top-5 z-10 border px-2.5 py-1 text-[11px] font-semibold",
        isOperating
          ? "border-[#0066cc]/20 bg-[#0066cc]/8 text-[#0066cc]"
          : "border-[#d2d2d7] bg-[#f5f5f7] text-[#7a7a7a]",
      )}>
        {app.status ?? "In Development"}
      </Badge>

      <div className={cn(
        "mb-8 flex size-11 items-center justify-center rounded-full transition-colors duration-300",
        isOperating
          ? "bg-[#d2d2d7]/55 text-[#1d1d1f] group-hover:bg-[#0066cc] group-hover:text-white"
          : "bg-[#e8e8ed] text-[#7a7a7a]",
      )}>
        <app.icon className="size-5" />
      </div>

      <div className="flex min-h-0 flex-1 flex-col text-left">
        <div>
          <h3 className={cn(
            "mb-2 whitespace-pre-line text-[21px] font-semibold leading-tight tracking-[-0.23px] transition-colors",
            isOperating ? "text-[#1d1d1f] group-hover:text-[#0066cc]" : "text-[#333333]",
          )}>
            {app.title}
          </h3>
          <p className={cn(
            "text-sm leading-[1.5] tracking-[-0.22px]",
            isOperating ? "text-[#55555a]" : "text-[#7a7a7a]",
          )}>{app.subtitle}</p>
        </div>
        <div className="mt-auto flex items-end justify-between gap-3 pt-7">
          <span className={cn("text-xs", isOperating ? "text-[#0066cc]" : "text-[#7a7a7a]")}>{app.category}</span>
          <span className={cn(
            "grid size-8 place-items-center rounded-full transition-colors",
            isOperating ? "bg-[#f5f5f7] text-[#0066cc] group-hover:bg-[#0066cc] group-hover:text-white" : "bg-[#e8e8ed] text-[#7a7a7a]",
          )}>
            <ArrowRight className="size-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <Link
      to={app.href}
      className="spider-app-enter group relative block h-full"
      style={animationStyle}
      {...prefetchHandlers}
    >
      {content}
    </Link>
  )
}

function LatestDataCard() {
  const dashboardQuery = useQuery({
    queryKey: ["spider-line-dashboard", ""],
    queryFn: ({ signal }) => fetchDashboardStats({ signal }),
    staleTime: 60 * 1000,
    retry: false,
  })
  const latestDate = dashboardQuery.data?.latestDate ?? ""
  const displayDateTime = latestDate
    ? `${latestDate.slice(0, 10).replaceAll("-", ".")} ${latestDate.slice(11)}`
    : dashboardQuery.isPending ? "Loading" : "Unavailable"

  return (
    <aside
      className="flex min-h-11 items-center gap-3 rounded-full bg-[#fafafc] px-4 py-2"
      aria-label="Last algorithm run time"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#d2d2d7]/55 text-[#0066cc]">
        <CalendarClock className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-normal tracking-[-0.08px] text-[#7a7a7a]">Last algorithm run time</p>
        <p className="whitespace-nowrap text-xs font-semibold tabular-nums text-[#1d1d1f]">
          {displayDateTime}
        </p>
      </div>
    </aside>
  )
}

export function L0SpiderHomePage() {
  return (
    <div className="spider-home h-full min-h-0 min-w-0 overflow-y-auto bg-[#f5f5f7] text-[#1d1d1f]">
      <nav className="sticky top-0 z-40 h-11 bg-black text-white" aria-label="Global navigation">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <Link to="/" className="text-xs font-semibold tracking-[0.08em]">SPIDER</Link>
          <div className="flex items-center gap-3 text-xs text-white/75 sm:gap-6">
            <a href="#spider-apps" className="hidden transition-colors hover:text-white sm:inline">Applications</a>
            <a href="#line-dashboard" className="hidden transition-colors hover:text-white sm:inline">Dashboard</a>
            <Link to="/manual" className="hidden transition-colors hover:text-white md:inline">User Manual</Link>
            <LanguageSwitcher />
          </div>
        </div>
      </nav>

      <div className="sticky top-11 z-30 h-[52px] border-b border-black/8 bg-[#f5f5f7]/85 backdrop-blur-[20px] backdrop-saturate-[180%]">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <strong className="text-[17px] font-semibold tracking-[-0.37px]">SCS ETCH SPIDER</strong>
          <a href="#spider-apps" className="rounded-full bg-[#0066cc] px-4 py-2 text-xs text-white transition-transform active:scale-95">
            Get Started
          </a>
        </div>
      </div>

      <header className="flex min-h-[500px] items-center bg-white px-5 py-20 sm:px-8">
        <div className="mx-auto flex w-full max-w-[980px] flex-col items-center text-center">
          <p className="mb-5 text-sm font-semibold tracking-[-0.22px] text-[#0066cc]">L0 PROCESS INTELLIGENCE</p>
          <h1 className="max-w-4xl text-[28px] font-semibold leading-[1.07] tracking-[-0.28px] text-[#1d1d1f] min-[420px]:text-[34px] min-[641px]:text-[40px] min-[1069px]:text-[56px]">
            SCS ETCH SPIDER
          </h1>
          <p className="mt-5 max-w-full break-keep text-[21px] font-normal leading-[1.4] tracking-[-0.23px] text-[#333333] sm:text-[24px]">
            Start in-SPEC process and inter-equipment anomaly detection from one screen.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="#spider-apps" className="rounded-full bg-[#0066cc] px-[22px] py-[11px] text-[17px] text-white transition-colors active:scale-95 hover:bg-[#0071e3]">
              Explore Apps
            </a>
            <a href="#line-dashboard" className="rounded-full border border-[#0066cc] bg-white px-[22px] py-[10px] text-[17px] text-[#0066cc] transition-colors active:scale-95 hover:bg-[#f5f5f7]">
              View Dashboard
            </a>
          </div>
          <div className="mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row">
            <LatestDataCard />
            <aside
              className="flex min-h-11 items-center gap-3 rounded-full bg-[#fafafc] px-4 py-2"
              aria-label="Development and operations contacts"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#d2d2d7]/55 text-[#0066cc]">
                <Users className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 text-left">
                <p className="text-[10px] font-normal tracking-[-0.08px] text-[#7a7a7a]">Development · Operations</p>
                <p className="whitespace-nowrap text-xs font-semibold text-[#1d1d1f]">Contacts: Sanghyeon Choi, Taehwan Kang</p>
              </div>
            </aside>
          </div>
        </div>
      </header>

      <main>
        <section id="spider-apps" className="scroll-mt-24 bg-[#f5f5f7] px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1440px]">
            <div className="mb-10 max-w-3xl">
              <p className="mb-3 text-sm font-semibold text-[#0066cc]">L0 SPIDER</p>
              <h2 className="text-[34px] font-semibold leading-[1.15] tracking-[-0.37px] sm:text-[40px]">Every tool you need to detect anomalies.</h2>
              <p className="mt-4 text-[17px] leading-[1.47] tracking-[-0.37px] text-[#55555a]">
                Anomaly detection and Hard Limit recommendations powered by L0 Spider.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {spiderApps.map((app, index) => (
                app.empty
                  ? null
                  : <SpiderAppCard key={app.title} app={app} animationIndex={index} />
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[#272729] px-5 py-16 text-white sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1440px]">
            <div className="mb-10 max-w-3xl">
              <p className="mb-3 text-sm font-semibold text-[#2997ff]">EXPAND THE VIEW</p>
              <h2 className="text-[34px] font-semibold leading-[1.15] tracking-[-0.37px] sm:text-[40px]">Connected to broader processes.</h2>
              <p className="mt-4 text-[17px] leading-[1.47] tracking-[-0.37px] text-[#cccccc]">Anomaly detection apps powered by L1 and L3 data.</p>
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {spiderSuites.map((app, index) => {
                const className = "spider-app-enter group flex min-h-[220px] flex-col rounded-[18px] border border-white/12 bg-[#2a2a2c] p-6 transition-transform hover:-translate-y-1 active:scale-[0.98]"
                const style = { "--spider-app-enter-delay": `${(spiderApps.length + index) * 55}ms` }
                const content = (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <span className="grid size-11 place-items-center rounded-full bg-[#d2d2d7]/20 text-white"><app.icon className="size-5" /></span>
                      <Badge className="border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-[#cccccc]">{app.status}</Badge>
                    </div>
                    <h3 className="mt-8 text-[21px] font-semibold leading-tight tracking-[-0.23px]">{app.title}</h3>
                    <p className="mt-2 text-sm leading-[1.5] text-[#cccccc]">{app.subtitle}</p>
                    <div className="mt-auto flex items-end justify-between pt-7 text-xs text-[#2997ff]">
                      <span>{app.category}</span>
                      <span className="grid size-8 place-items-center rounded-full bg-white/8"><ArrowRight className="size-4" /></span>
                    </div>
                  </>
                )
                return app.dialog === "defect" ? (
                  <DefectSpiderDialog key={app.title}>
                    <button type="button" className={cn(className, "cursor-pointer text-left")} style={style}>{content}</button>
                  </DefectSpiderDialog>
                ) : app.externalHref ? (
                  <a key={app.title} href={app.externalHref} target="_blank" rel="noopener noreferrer" className={className} style={style}>{content}</a>
                ) : (
                  <PrefetchLink key={app.title} to={app.href} className={className} style={style}>{content}</PrefetchLink>
                )
              })}
            </div>
          </div>
        </section>

        <section id="line-dashboard" className="scroll-mt-24 bg-white px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1440px]">
            <LineAnomalyDashboard />
          </div>
        </section>
      </main>

      <footer className="bg-[#f5f5f7] px-5 py-12 text-xs text-[#7a7a7a] sm:px-8">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-3 border-t border-[#d2d2d7] pt-5 sm:flex-row sm:items-center sm:justify-between">
          <span>SCS ETCH SPIDER</span>
          <span>Integrated Process Anomaly Detection Service</span>
        </div>
      </footer>
    </div>
  )
}
