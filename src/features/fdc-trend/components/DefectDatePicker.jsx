import { useEffect, useRef, useState } from "react"
import { format } from "date-fns"
import { CalendarDays } from "lucide-react"
import { enUS, ko, zhCN } from "react-day-picker/locale"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { useLanguage } from "@/i18n"
import "./defect-date-picker.css"

const DATE_TEXT = {
  ko: { locale: ko, open: "조회 날짜 선택", empty: "날짜", legend: "이상감지 결과가 있는 날짜 · 회색 날짜는 데이터가 없어 선택할 수 없습니다." },
  en: { locale: enUS, open: "Select a date", empty: "Date", legend: "Dates with anomaly results · Gray dates have no data and cannot be selected." },
  "zh-CN": { locale: zhCN, open: "选择查询日期", empty: "日期", legend: "有异常检测结果的日期 · 灰色日期没有数据，无法选择。" },
}

const toDate = (day) => {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(year, month - 1, date)
}

// 이상감지 폴더가 있는 날짜(dates, "YYYY-MM-DD")만 고를 수 있는 달력. value는 지금 보고 있는 날짜.
export function DefectDatePicker({ value, dates, disabled = false, onSelect }) {
  const { language } = useLanguage()
  const t = DATE_TEXT[language] ?? DATE_TEXT.ko
  const [open, setOpen] = useState(false)
  const container = useRef(null)
  const available = new Set(dates)
  const sorted = [...available].sort()

  useEffect(() => {
    if (!open) return
    const close = (event) => { if (!container.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", escape)
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape) }
  }, [open])

  return <div ref={container} className="relative" data-i18n-skip>
    <Button type="button" variant="outline" size="sm" disabled={disabled || !sorted.length} aria-label={value ? `${t.open} · ${value}` : t.open} aria-expanded={open} title={t.open} onClick={() => setOpen((previous) => !previous)}>
      <CalendarDays className="size-4" aria-hidden="true" />{value || t.empty}
    </Button>
    {open && <div role="dialog" aria-label={t.open} className="defect-date-panel absolute left-0 top-full z-50 mt-2 rounded-lg border bg-background shadow-lg">
      <Calendar
        mode="single"
        locale={t.locale}
        selected={value ? toDate(value) : undefined}
        defaultMonth={toDate(value || sorted.at(-1))}
        startMonth={toDate(sorted[0])}
        endMonth={toDate(sorted.at(-1))}
        disabled={(day) => !available.has(format(day, "yyyy-MM-dd"))}
        modifiers={{ hasData: sorted.map(toDate) }}
        modifiersClassNames={{ hasData: "defect-date-has-data" }}
        classNames={{ today: "", disabled: "" }}
        onSelect={(day) => {
          if (!day) return
          setOpen(false)
          const key = format(day, "yyyy-MM-dd")
          if (key !== value) onSelect(key)
        }}
      />
      <p className="defect-date-legend border-t px-3 py-2 text-xs text-muted-foreground"><span aria-hidden="true" />{t.legend}</p>
    </div>}
  </div>
}
