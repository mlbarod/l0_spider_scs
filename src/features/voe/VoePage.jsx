import { useEffect, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { CurrentUserRegistration } from "@/components/common/CurrentUserRegistration"
import { QnaApp } from "./QnaApp"
import { qnaRepository, request } from "./repository"
import "./spider-apps.css"

function VoeBoard() {
  const [searchParams] = useSearchParams()
  const [identity, setIdentity] = useState(null)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    qnaRepository.reset()
    request("/api/voe/identity").then((value) => { if (active) setIdentity(value) })
      .catch((failure) => { if (active) setError(failure.message) })
    return () => { active = false; qnaRepository.reset() }
  }, [])
  if (!identity) return <main className="spider-app-theme spider-app-page grid flex-1 place-items-center"><div className="space-y-4 text-center"><p role={error ? "alert" : "status"}>{error || "Loading the VOE board…"}</p><Link to="/" className="underline">SPIDER main</Link></div></main>
  return <div className="spider-app-theme min-h-0 flex-1"><QnaApp key={searchParams.get("questionId") || "list"} initialQuestionId={searchParams.get("questionId")} user={identity.user} role={identity.role} /></div>
}

// SSO가 없으므로 IP에 등록된 knox_id로 사용자를 식별한다. 미등록 사용자는 먼저 knox_id를 등록한다.
export function VoePage() {
  return <CurrentUserRegistration><VoeBoard /></CurrentUserRegistration>
}
