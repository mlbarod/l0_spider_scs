import {
  ArrowLeft,
  ArchiveRestore,
  Bell,
  CheckCheck,
  ChevronRight,
  CircleHelp,
  Clock3,
  Eye,
  MessageCircle,
  LoaderCircle,
  PenLine,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react"
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { qnaFailureMessage } from "@/features/voe/errors"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/features/voe/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/features/voe/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/features/voe/select"
import { cn } from "@/lib/utils"
import { getRoleOption, getRolePolicy } from "./roles"
import { useNavigate } from "react-router-dom"
import DOMPurify from "dompurify"
import "./voe.css"
import { qnaRepository } from "@/features/voe/repository"
import { ACTION_LABELS, CATEGORIES, categoryLabel, filterPosts, MESSAGE_ROLE_LABELS, SELECTABLE_CATEGORIES, STATUS } from "@/features/voe/data"
import { translateText, useLanguage } from "@/i18n"

const RichTextEditor = lazy(() => import("@/features/voe/RichTextEditor").then((module) => ({ default: module.RichTextEditor })))

const DATE_LOCALES = { ko: "ko-KR", en: "en-US", "zh-CN": "zh-CN" }
// QnaApp이 렌더링 중 현재 언어를 갱신한다. 하위 화면의 날짜 형식을 언어와 맞춘다.
let dateLocale = "ko-KR"

function formatDateTime(value) {
  if (!value) return "-"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(date)
}

function StatusBadge({ status }) {
  const config = STATUS[status] ?? STATUS.waiting
  return <Badge variant={config.variant}><span className="size-1.5 rounded-full bg-current opacity-70" />{config.label}</Badge>
}

function CategoryBadge({ category }) {
  const { language } = useLanguage()
  const label = categoryLabel(category)
  return <Badge variant="outline" aria-label={`${translateText("Category", language)}: ${translateText(label, language)}`}>{label}</Badge>
}

function CategorySelect({ id, value, onValueChange, currentCategory }) {
  // 기존 글을 수정할 때는 지금 카테고리가 선택지에서 빠졌더라도 그대로 유지할 수 있게 한다.
  const options = SELECTABLE_CATEGORIES.includes(currentCategory) || !CATEGORIES.includes(currentCategory) ? SELECTABLE_CATEGORIES : [...SELECTABLE_CATEGORIES, currentCategory]
  return (
    <div className="grid gap-1.5 text-[11px] font-semibold text-[#55555a]">
      <label htmlFor={id}>Category</label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((category) => <SelectItem key={category} value={category}>{categoryLabel(category)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
}

function QnaTopBar({ onHome, view, unreadCount, onNavigate, role, deletedCount, onOpenDeleted, onOpenHistory }) {
  const currentLabel = view === "detail" ? "Question details" : view === "notifications" ? "Notifications" : "VOE"
  return (
    <div role="region" aria-label="VOE toolbar" className="spider-app-header flex h-[66px] items-center justify-between border-b border-[#d2d2d7] bg-white pl-9 pr-24">
      <div className="flex items-center gap-4">
        <Button type="button" variant="outline" className="report-back-button" onClick={onHome}><ArrowLeft className="size-4" />Main</Button>
        <nav className="flex items-center gap-2 text-[14px]" aria-label="VOE breadcrumb">
          <button type="button" className="bg-transparent font-medium text-[#8b9198] hover:text-[#0066cc]" onClick={() => onNavigate("list")}>L0 Spider</button>
          <ChevronRight className="size-3 text-[#a7aca9]" aria-hidden="true" />
          <button type="button" className={cn("bg-transparent font-medium", view === "list" ? "text-[#1d1d1f]" : "text-[#8b9198] hover:text-[#0066cc]")} onClick={() => onNavigate("list")}>VOE</button>
          {view !== "list" ? <><ChevronRight className="size-3 text-[#a7aca9]" aria-hidden="true" /><strong className="text-[#1d1d1f]">{currentLabel}</strong></> : null}
        </nav>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant="muted">{getRoleOption(role).label}</Badge>
        {role === "master" ? <Button type="button" variant="ghost" onClick={onOpenDeleted}><Trash2 className="size-4" />Deleted items {deletedCount}</Button> : null}
        {role === "master" ? <Button type="button" variant="ghost" onClick={onOpenHistory}><Clock3 className="size-4" />Change history</Button> : null}
        <Button type="button" variant="ghost" className="relative" onClick={() => onNavigate("notifications")} aria-label="VOE notifications">
          <Bell className="size-4" />Notifications
          {unreadCount ? <span className="grid min-w-5 place-items-center rounded-full bg-[#b64c45] px-1 text-[12px] font-bold text-white">{unreadCount}</span> : null}
        </Button>
      </div>
    </div>
  )
}

function PostListView({ posts, allPosts, statusFilter, setStatusFilter, onSelect, onWrite }) {
  const counts = useMemo(() => ({
    all: allPosts.length,
    waiting: allPosts.filter((post) => post.status === "waiting").length,
    active: allPosts.filter((post) => post.status === "active").length,
    completed: allPosts.filter((post) => post.status === "completed").length,
  }), [allPosts])

  return (
    <main id="qna-main" tabIndex="-1" className="h-[calc(100%_-_66px)] overflow-y-auto bg-[#f5f5f7]">
      <div className="mx-auto w-full max-w-[1420px] px-10 pb-20 pt-10">
        <section className="flex items-end justify-between gap-10 pb-8" aria-labelledby="qna-title">
          <div>
            <p className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.12em] text-[#0066cc]"><span className="size-1.5 rounded-full bg-[#0071e3]" /> VOE desk</p>
            <h1 id="qna-title" className="m-0 text-[34px] font-[680] tracking-[-.045em] text-[#1d1d1f]">Questions and answers in one place.</h1>
            <p className="mt-3 text-[14px] text-[#6e6e73]">Request a feature or submit an inquiry.</p>
          </div>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="VOE status summary">
            <div className="min-w-28 rounded-[10px] border border-[#ead9bb] bg-[#fffaf1] px-4 py-3"><span className="text-[10px] font-semibold text-[#94600f]">Awaiting reply</span><strong className="mt-1 block text-[21px] text-[#6f470a]">{counts.waiting}</strong></div>
            <div className="min-w-28 rounded-[10px] border border-[#caddeb] bg-[#f3f8fb] px-4 py-3"><span className="text-[10px] font-semibold text-[#3a6482]">Reply in progress</span><strong className="mt-1 block text-[21px] text-[#294e68]">{counts.active}</strong></div>
            <div className="min-w-28 rounded-[10px] border border-[#cce8da] bg-[#f0faf5] px-4 py-3"><span className="text-[10px] font-semibold text-[#187a50]">Answered</span><strong className="mt-1 block text-[21px] text-[#12623f]">{counts.completed}</strong></div>
          </div>
        </section>

        <section className="overflow-hidden rounded-[18px] border border-[#e0e0e0] bg-white" aria-label="VOE post list">
          <div className="flex items-center justify-between border-b border-[#e0e0e0] px-5 py-4">
            <div>
              <h2 className="m-0 text-[17px] font-[680] tracking-[-.025em] text-[#1d1d1f]">VOE Board</h2>
              <p className="mt-1 text-[12px] text-[#6e6e73]">Post a question and continue the conversation with the person in charge.</p>
            </div>
            <Button type="button" size="lg" className="qna-write-button h-[52px] min-w-[168px] px-7" onClick={onWrite}>
              <span className="qna-write-icon" aria-hidden="true"><PenLine /></span>
              <span className="qna-write-label">Write a question</span>
            </Button>
          </div>
          <div className="border-b border-[#e0e0e0] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center rounded-full bg-[#f5f5f7] p-1" role="group" aria-label="Status filter">
                {[
                  ["all", "All", counts.all],
                  ["waiting", "Awaiting reply", counts.waiting],
                  ["active", "Reply in progress", counts.active],
                  ["completed", "Answered", counts.completed],
                ].map(([value, label, count]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={statusFilter === value}
                    className={cn("h-8 rounded-full bg-transparent px-3 text-[14px] font-semibold text-[#55555a] outline-none transition hover:text-[#1d1d1f] focus-visible:ring-[3px] focus-visible:ring-[rgba(0,102,204,.18)]", statusFilter === value && "bg-white text-[#0066cc] shadow-sm")}
                    onClick={() => setStatusFilter(value)}
                  >
                    {label} {count}
                  </button>
                ))}
              </div>
              <span className="text-[14px] text-[#55555a]">Posts <strong className="text-[#1d1d1f]">{posts.length}</strong></span>
            </div>
          </div>

          {posts.length ? (
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)_150px_120px_70px] items-center gap-4 border-b border-[#e0e0e0] bg-[#fafafc] px-6 py-3 text-[14px] font-semibold text-[#55555a]" aria-hidden="true">
                <span>Title</span><span>Posted</span><span>Author</span><span className="text-right">Views</span>
              </div>
              <div className="divide-y divide-[#e8e8ed]">
              {posts.map((post) => (
                <article key={post.id} className="group relative">
                  <button type="button" className="grid w-full grid-cols-[minmax(0,1fr)_150px_120px_70px] items-center gap-4 bg-white px-6 py-5 text-left transition hover:bg-[#f5f5f7] focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[rgba(0,102,204,.18)]" onClick={() => onSelect(post.id)}>
                    <span className="min-w-0">
                      <span className="mb-2 flex flex-wrap items-center gap-2"><StatusBadge status={post.status} /><CategoryBadge category={post.category} /><small className="ml-1 text-[10px] font-semibold text-[#6e6e73]">{post.id}</small></span>
                      <strong className="block truncate text-[15px] font-[650] tracking-[-.015em] text-[#1d1d1f] transition group-hover:text-[#0066cc]">{post.title}</strong>
                      <span className="mt-1.5 block truncate text-[12px] text-[#55555a]">{post.excerpt}</span>
                      <small className="mt-3 block text-[10px] text-[#6e6e73]"><span>Last updated</span> {formatDateTime(post.updatedAt)} · <span>Replies</span> {post.messages.filter((message) => !message.hidden).length}</small>
                    </span>
                    <span className="text-[14px] text-[#55555a]">{formatDateTime(post.createdAt)}</span>
                    <span className="flex items-center gap-1.5 text-[14px] text-[#55555a]"><UserRound className="size-3.5" />{post.author}</span>
                    <span className="flex items-center justify-end gap-2 text-[14px] text-[#6e6e73]"><Eye className="size-3.5" />{post.views}<ChevronRight className="size-4 transition group-hover:translate-x-0.5 group-hover:text-[#0066cc]" /></span>
                  </button>
                </article>
              ))}
              </div>
            </div>
          ) : (
            <div className="grid min-h-[360px] place-items-center px-6 py-16 text-center">
              <div><span className="mx-auto grid size-12 place-items-center rounded-full bg-[#f5f5f7] text-[#7b827e]"><MessageCircle className="size-5" /></span><strong className="mt-4 block text-[15px]">{statusFilter === "all" ? "No questions have been posted." : "No questions match the selected status."}</strong><p className="mt-2 text-[12px] text-[#6e6e73]">Try writing a new question.</p><div className="mt-5 flex justify-center gap-2">{statusFilter !== "all" ? <Button variant="outline" onClick={() => setStatusFilter("all")}>Show all</Button> : null}<Button onClick={onWrite}><PenLine className="size-4" />Write a question</Button></div></div>
            </div>
          )}
        </section>

        <p className="mt-4 flex items-center gap-2 text-[12px] text-[#6e6e73]"><CircleHelp className="size-3.5" />Questions, replies and status changes are saved to the L0 Spider DB.</p>
      </div>
    </main>
  )
}

function plainTextToHtml(value) {
  const escaped = String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
  return `<p>${escaped.replace(/\n/g, "<br>")}</p>`
}

function EditQuestionDialog({ post, open, onOpenChange, onSave }) {
  const [title, setTitle] = useState(post?.title ?? "")
  const [category, setCategory] = useState(CATEGORIES.includes(post?.category) ? post.category : "기타")
  const [content, setContent] = useState(post?.content ?? "")
  // 수정창은 열 때마다 새로 마운트합니다. 늦은 조회 응답과 초안을 분리합니다.
  const [initialContent] = useState(post?.content ?? "")
  const [plainText, setPlainText] = useState(() => new DOMParser().parseFromString(post?.content ?? "", "text/html").body.textContent ?? "")

  const submit = (event) => {
    event.preventDefault()
    if (!title.trim() || !plainText.trim()) return
    onSave({ title: title.trim(), category, content, excerpt: plainText.trim().slice(0, 100) })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] w-[min(760px,calc(100vw-64px))]">
        <header className="border-b border-[#e0e0e0] px-7 py-5"><DialogTitle className="text-[18px] font-[680]">Edit question</DialogTitle><DialogDescription className="mt-1 text-[11px] text-[#6e6e73]">Changes the question in the DB after checking the current user and author permissions.</DialogDescription></header>
        <form id="qna-edit-form" className="grid gap-4 overflow-y-auto px-7 py-6" onSubmit={submit}>
          <CategorySelect id="qna-edit-category" value={category} onValueChange={setCategory} currentCategory={post?.category} />
          <label className="grid gap-1.5 text-[11px] font-semibold">Title<Input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <div><label className="mb-1.5 block text-[11px] font-semibold">Body</label><Suspense fallback={<div className="grid min-h-[280px] place-items-center rounded-[10px] border border-[#d2d2d7] bg-[#fafafc] text-[11px] text-[#6e6e73]">Preparing the editor…</div>}><RichTextEditor key={post?.questionId} initialContent={initialContent} onChange={(html, text) => { setContent(html); setPlainText(text) }} /></Suspense></div>
        </form>
        <footer className="flex justify-end gap-2 border-t border-[#e0e0e0] bg-[#fafafc] px-7 py-4"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" form="qna-edit-form"><Pencil className="size-4" />Save changes</Button></footer>
      </DialogContent>
    </Dialog>
  )
}

function PostDetailView({ post, onBack, onMutate, currentRole, currentUser, busy, onFailure }) {
  const [replyEditorOpen, setReplyEditorOpen] = useState(false)
  const [replyContent, setReplyContent] = useState("")
  const [replyPlainText, setReplyPlainText] = useState("")
  const [editQuestionOpen, setEditQuestionOpen] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState(null)
  const [editingMessageBody, setEditingMessageBody] = useState("")
  const [editingMessageContent, setEditingMessageContent] = useState("")
  const { language } = useLanguage()
  const t = (value) => translateText(value, language)
  if (!post) return null

  const policy = getRolePolicy(currentRole)
  const canEditQuestion = currentRole === "master" || currentUser.userId === post.authorUserId
  const canRemoveQuestion = currentRole === "master" || (currentUser.userId === post.authorUserId && !post.messages.some((message) => !message.hidden))
  const visibleMessages = post.messages.filter((message) => !message.hidden)

  const updateStatus = (status) => onMutate(
    () => qnaRepository.updateQuestion(post.questionId, { operation: "status", status }),
    "Status changed.",
  )

  const submitReply = async () => {
    const body = replyPlainText.trim()
    if (!body) { onFailure("Enter a reply."); return }
    const succeeded = await onMutate(
      () => qnaRepository.createMessage(post.questionId, { bodyHtml: replyContent }),
      "Reply posted.",
    )
    if (!succeeded) return
    setReplyContent("")
    setReplyPlainText("")
    setReplyEditorOpen(false)
  }

  const closeReplyEditor = () => {
    setReplyContent("")
    setReplyPlainText("")
    setReplyEditorOpen(false)
  }

  const startEditingMessage = (message) => {
    setEditingMessageId(message.id)
    setEditingMessageBody(message.body)
    setEditingMessageContent(message.content ?? plainTextToHtml(message.body))
  }

  const closeMessageEditor = () => {
    setEditingMessageId(null)
    setEditingMessageBody("")
    setEditingMessageContent("")
  }

  const saveEditedMessage = async (message) => {
    const body = editingMessageBody.trim()
    if (!body) return
    const succeeded = await onMutate(
      () => qnaRepository.updateMessage(post.questionId, message.messageId, { bodyHtml: editingMessageContent }),
      "Your post was updated.",
    )
    if (!succeeded) return
    closeMessageEditor()
  }

  const markFinal = (messageId) => onMutate(
    () => qnaRepository.updateQuestion(post.questionId, { operation: "final", messageId }),
    "Marked as the final answer and set the status to Answered.",
  )

  return (
    <main id="qna-main" tabIndex="-1" className="qna-detail h-[calc(100%_-_66px)] overflow-y-auto bg-[#f5f5f7]">
      <div className="qna-board-container pb-24 pt-8">
        <button type="button" className="mb-5 inline-flex items-center gap-2 bg-transparent text-[14px] font-semibold text-[#6e6e73] hover:text-[#0066cc]" onClick={onBack}><ArrowLeft className="size-4" />Question list</button>
        <div className="grid min-w-0 gap-5">
          <aside className="qna-detail-summary" aria-label="Question management">
            <section className="rounded-[13px] border border-[#e0e0e0] bg-white p-5"><h2 className="text-[13px] font-[680]">Processing status</h2><p className="mb-4 mt-1 text-[11px] text-[#6e6e73]">{policy.canChangeQnaStatus ? "Masters can change the status, including back to a previous one." : "General users cannot change the status."}</p>{policy.canChangeQnaStatus ? <Select value={post.status} onValueChange={updateStatus}><SelectTrigger aria-label="Change status"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(STATUS).map(([value, config]) => <SelectItem className="text-[15px]" key={value} value={value}>{config.label}</SelectItem>)}</SelectContent></Select> : <StatusBadge status={post.status} />}</section>
            <section className="rounded-[13px] border border-[#e0e0e0] bg-white p-5"><h2 className="text-[13px] font-[680]">Last updated</h2><p className="mt-3 text-[11px] text-[#6e6e73]">{formatDateTime(post.updatedAt)}</p></section>
            {policy.canMarkFinalAnswer ? <aside className="rounded-[13px] border border-[#cfe6da] bg-[#f3faf6] p-5 text-[#30634d]"><Sparkles className="size-5" /><strong className="mt-3 block text-[12px]">Select the final answer.</strong><p className="mt-1 text-[11px] leading-5 text-[#486956]">Selecting the reply that resolves the question automatically marks it as answered.</p></aside> : null}
          </aside>
          <div className="min-w-0 space-y-5">
            <article className="rounded-[14px] border border-[#e0e0e0] bg-white p-7 shadow-[0_1px_2px_rgba(15,23,42,.03)]">
              <div className="flex flex-wrap items-center gap-2"><StatusBadge status={post.status} /><CategoryBadge category={post.category} /><span className="ml-auto text-[10px] font-semibold text-[#6e6e73]">{post.id}</span>{canEditQuestion ? <Button type="button" size="sm" variant="ghost" onClick={() => setEditQuestionOpen(true)}><Pencil className="size-3.5" />Edit question</Button> : null}{canRemoveQuestion ? <Button type="button" size="sm" variant="ghost" className="text-[#a13f39]" onClick={() => onMutate(() => qnaRepository.updateQuestion(post.questionId, { operation: "hide" }), "Question deleted.", onBack)}><Trash2 className="size-3.5" />Delete question</Button> : null}</div>
              <h1 className="mb-3 mt-5 text-[26px] font-[680] leading-[1.35] tracking-[-.035em] text-[#1d1d1f]">{post.title}</h1>
              <div className="flex items-center gap-4 border-b border-[#e8e8ed] pb-5 text-[11px] text-[#55555a]"><span className="flex items-center gap-1.5"><UserRound className="size-3.5" />{post.author}</span><span className="flex items-center gap-1.5"><Clock3 className="size-3.5" />{formatDateTime(post.createdAt)}</span><span className="flex items-center gap-1.5"><Eye className="size-3.5" />Views {post.views}</span></div>
              <div className="qna-rendered-content qna-question-content py-6" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(post.content) }} />
            </article>

            <section className="overflow-hidden rounded-[18px] border border-[#e0e0e0] bg-white" aria-labelledby="conversation-title">
              <header className="flex items-center justify-between border-b border-[#e0e0e0] px-6 py-4"><div><h2 id="conversation-title" className="text-[15px] font-[680]">Replies and follow-up</h2><p className="mt-1 text-[12px] text-[#6e6e73]">Only separately written replies and comments are shown.</p></div><Badge variant="outline">Messages {visibleMessages.length}</Badge></header>
              <div className="space-y-0 px-6 py-2">
                {visibleMessages.map((message, index) => {
                  const isOwner = message.role.includes("담당자")
                  return (
                    <article key={message.id} className="relative flex gap-4 py-5">
                      {index < visibleMessages.length - 1 ? <span className="absolute bottom-0 left-[17px] top-14 w-px bg-[#e5e9e6]" aria-hidden="true" /> : null}
                      <Avatar className="size-9"><AvatarFallback className={cn(isOwner && "bg-[#f5f5f7] text-[#42677f]")}>{message.author.slice(0, 1)}</AvatarFallback></Avatar>
                      <div className={cn("min-w-0 flex-1 rounded-[11px] border p-4", message.isFinal ? "border-[#a9d8c1] bg-[#f3fbf7]" : "border-[#e0e0e0] bg-[#fafafc]")}>
                        <div className="mb-2 flex flex-wrap items-center gap-2"><strong className="text-[12px]">{message.author}</strong><Badge variant={isOwner ? "blue" : "muted"}>{MESSAGE_ROLE_LABELS[message.role] ?? message.role}</Badge>{message.isFinal ? <Badge><CheckCheck className="size-3" />Final answer</Badge> : null}<time className="ml-auto text-[9px] text-[#6e6e73]">{formatDateTime(message.time)}</time></div>
                        {editingMessageId === message.id ? <div className="grid gap-2"><Suspense fallback={<div className="grid min-h-[160px] place-items-center rounded-[10px] border border-[#d2d2d7] bg-white text-[11px] text-[#6e6e73]">Preparing the editor…</div>}><RichTextEditor key={message.id} initialContent={editingMessageContent} ariaLabel="Reply edit editor" toolbarLabel="Reply edit formatting tools" placeholder={t("Enter the reply or comment to edit.")} compact onChange={(html, text) => { setEditingMessageContent(html); setEditingMessageBody(text) }} /></Suspense><div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={closeMessageEditor}>Cancel</Button><Button type="button" size="sm" onClick={() => saveEditedMessage(message)} disabled={!editingMessageBody.trim()}>Save</Button></div></div> : message.content ? <div className="qna-rendered-content qna-message-content" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(message.content) }} /> : <p className="qna-rendered-content qna-message-content m-0 whitespace-pre-wrap text-[13px] leading-6 text-[#55555a]">{message.body}</p>}
                        {currentRole === "master" || currentUser.userId === message.authorUserId ? <div className="mt-3 flex justify-end gap-1"><Button type="button" size="sm" variant="ghost" onClick={() => startEditingMessage(message)}><Pencil className="size-3.5" />Edit</Button><Button type="button" size="sm" variant="ghost" className="text-[#a13f39]" onClick={() => onMutate(() => qnaRepository.updateMessage(post.questionId, message.messageId, { operation: "hide" }), "Reply deleted.")}><Trash2 className="size-3.5" />Delete</Button>{policy.canMarkFinalAnswer && !message.isFinal ? <Button type="button" size="sm" variant="ghost" onClick={() => markFinal(message.messageId)}><CheckCheck className="size-3.5" />Mark as final answer</Button> : null}</div> : policy.canMarkFinalAnswer && !message.isFinal ? <div className="mt-3 flex justify-end"><Button type="button" size="sm" variant="ghost" onClick={() => markFinal(message.messageId)}><CheckCheck className="size-3.5" />Mark as final answer</Button></div> : null}
                      </div>
                    </article>
                  )
                })}
                {!visibleMessages.length ? <p className="py-10 text-center text-[12px] text-[#6e6e73]">No replies or comments yet.</p> : null}
              </div>
              <div className="border-t border-[#e0e0e0] bg-[#fafafc] p-5">
                <div className="mb-2 flex items-center justify-between"><strong className="text-[11px] font-semibold text-[#42474c]">Additional reply</strong>{!replyEditorOpen ? <Button type="button" size="sm" variant="outline" onClick={() => setReplyEditorOpen(true)}><PenLine className="size-3.5" />Write a reply</Button> : null}</div>
                {replyEditorOpen ? <><Suspense fallback={<div className="grid min-h-[160px] place-items-center rounded-[10px] border border-[#d2d2d7] bg-white text-[11px] text-[#6e6e73]">Preparing the editor…</div>}><RichTextEditor ariaLabel="Additional reply editor" toolbarLabel="Additional reply formatting tools" placeholder={t("Enter your findings or a follow-up question.")} compact onChange={(html, text) => { setReplyContent(html); setReplyPlainText(text) }} /></Suspense><div className="mt-3 flex items-center justify-between"><span className="text-[9px] text-[#6e6e73]">Saved to the DB under your knox_id.</span><div className="flex gap-2"><Button type="button" variant="ghost" onClick={closeReplyEditor} disabled={busy}>Cancel</Button><Button type="button" onClick={submitReply} disabled={busy}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}{busy ? "Posting…" : "Post reply"}</Button></div></div></> : <p className="m-0 text-[12px] text-[#6e6e73]">Click Write a reply to open the editor here.</p>}
              </div>
            </section>
          </div>
        </div>
      </div>
      {editQuestionOpen ? <EditQuestionDialog key={post.questionId} post={post} open={editQuestionOpen} onOpenChange={setEditQuestionOpen} onSave={async (changes) => { const succeeded = await onMutate(() => qnaRepository.updateQuestion(post.questionId, { title: changes.title, category: changes.category, bodyHtml: changes.content }), "Question updated."); if (succeeded) setEditQuestionOpen(false) }} /> : null}
    </main>
  )
}

function NotificationsView({ notifications, onReadAll, onOpenPost }) {
  const unreadCount = notifications.filter((item) => !item.read).length
  return (
    <main id="qna-main" tabIndex="-1" className="h-[calc(100%_-_66px)] overflow-y-auto bg-[#f5f5f7]">
      <div className="mx-auto w-full max-w-[980px] px-10 pb-24 pt-10">
        <section className="mb-7 flex items-end justify-between"><div><p className="mb-2 text-[10px] font-bold uppercase tracking-[.12em] text-[#0071e3]">VOE notifications</p><h1 className="text-[30px] font-[680] tracking-[-.04em]">Never miss a reply.</h1><p className="mt-2 text-[13px] text-[#70777c]">Check replies and status changes on your questions.</p></div><Button variant="outline" disabled={!unreadCount} onClick={onReadAll}><CheckCheck className="size-4" />Mark all as read</Button></section>
        <section className="overflow-hidden rounded-[14px] border border-[#e0e0e0] bg-white" aria-label="VOE notification list">
          <header className="flex items-center justify-between border-b border-[#e0e0e0] px-6 py-4"><strong className="text-[13px]">All notifications</strong><Badge variant={unreadCount ? "amber" : "muted"}>Unread {unreadCount}</Badge></header>
          <div className="divide-y divide-[#e8e8ed]">{notifications.map((item) => <button key={item.id} type="button" className={cn("group flex w-full items-center gap-4 bg-white px-6 py-5 text-left transition hover:bg-[#f5f5f7]", !item.read && "bg-[#fafafc]")} onClick={() => onOpenPost(item)}><span className={cn("grid size-10 shrink-0 place-items-center rounded-full", item.icon === "complete" ? "bg-[#eaf7f1] text-[#187a50]" : "bg-[#eff6fb] text-[#42677f]")}>{item.icon === "complete" ? <CheckCheck className="size-4" /> : <MessageCircle className="size-4" />}</span><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><strong className="text-[13px] font-[650] text-[#1d1d1f]">{ACTION_LABELS[item.title] ?? item.title}</strong>{!item.read ? <i className="size-1.5 rounded-full bg-[#0071e3]" role="img" aria-label="Unread" /> : null}</span><small className="mt-1 block truncate text-[11px] text-[#55555a]">{item.detail}</small></span><time className="text-[10px] text-[#55555a]">{formatDateTime(item.time)}</time><ChevronRight className="size-4 text-[#6e6e73] transition group-hover:translate-x-0.5 group-hover:text-[#0066cc]" /></button>)}</div>
        </section>
      </div>
    </main>
  )
}

function WriteQuestionDialog({ open, onOpenChange, onSubmit, returnFocusRef, busy, onFailure }) {
  const { language } = useLanguage()
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState("기타")
  const [content, setContent] = useState("")
  const [plainText, setPlainText] = useState("")
  const [errors, setErrors] = useState({})
  const [editorKey, setEditorKey] = useState(0)
  const submittedRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setTitle("")
    setCategory("기타")
    setContent("")
    setPlainText("")
    setErrors({})
    submittedRef.current = false
    setEditorKey((current) => current + 1)
  }, [open])

  const submit = (event) => {
    event.preventDefault()
    if (busy) return
    const nextErrors = {}
    if (!title.trim()) nextErrors.title = "Enter a title."
    if (!plainText.trim()) nextErrors.content = "Enter the body."
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) { onFailure(Object.values(nextErrors).map((message) => translateText(message, language)).join(" ")); return }
    submittedRef.current = true
    onSubmit({ title: title.trim(), category, content })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto]" aria-describedby="write-question-description" onCloseAutoFocus={(event) => { event.preventDefault(); window.requestAnimationFrame(() => { if (submittedRef.current) document.querySelector("#qna-main")?.focus(); else returnFocusRef.current?.focus() }) }}>
        <header className="border-b border-[#e0e0e0] px-7 py-5 pr-16"><DialogTitle className="text-[19px] font-[680] tracking-[-.025em]">New question</DialogTitle><DialogDescription id="write-question-description" className="mt-1 text-[12px] text-[#55555a]">Choose a category, then enter a title and your inquiry.</DialogDescription></header>
        <form id="qna-write-form" className="overflow-y-auto px-7 py-6" onSubmit={submit} noValidate>
          <CategorySelect id="qna-write-category" value={category} onValueChange={setCategory} />
          <label className="mt-5 grid gap-1.5 text-[11px] font-semibold text-[#55555a]">Title <Input value={title} onChange={(event) => setTitle(event.target.value)} aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? "qna-title-error" : undefined} placeholder="Summarize your question in one sentence" />{errors.title ? <small id="qna-title-error" className="text-[10px] text-[#b64c45]">{errors.title}</small> : null}</label>
          <div className="mt-5"><label className="mb-1.5 block text-[11px] font-semibold text-[#55555a]">Body</label><Suspense fallback={<div className="grid min-h-[280px] place-items-center rounded-[10px] border border-[#d2d2d7] bg-[#fafafc] text-[11px] text-[#6e6e73]">Preparing the editor…</div>}><RichTextEditor key={editorKey} onChange={(html, text) => { setContent(html); setPlainText(text) }} error={Boolean(errors.content)} /></Suspense>{errors.content ? <small className="mt-1.5 block text-[10px] text-[#b64c45]">{errors.content}</small> : null}</div>
        </form>
        <footer className="flex items-center justify-between border-t border-[#e0e0e0] bg-[#fafafc] px-7 py-4"><span className="text-[12px] text-[#6e6e73]">Your post is saved to the L0 Spider DB.</span><div className="flex gap-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button><Button type="submit" form="qna-write-form" className="h-[41px]" disabled={busy}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}{busy ? "Posting…" : "Post question"}</Button></div></footer>
      </DialogContent>
    </Dialog>
  )
}

export function QnaApp({ user, role, initialView = "list", initialQuestionId }) {
  const navigateHome = useNavigate()
  const { language } = useLanguage()
  dateLocale = DATE_LOCALES[language] ?? "ko-KR"
  const initialRole = role
  const [initialSnapshot] = useState(() => qnaRepository.read())
  const hasCachedSnapshot = initialSnapshot.posts.length > 0 || initialSnapshot.notifications.length > 0
  const [posts, setPosts] = useState(initialSnapshot.posts)
  const [notifications, setNotifications] = useState(initialSnapshot.notifications)
  const [statusFilter, setStatusFilter] = useState("all")
  const [view, setView] = useState(initialView)
  const [selectedId, setSelectedId] = useState(initialSnapshot.posts.find((post) => !post.hidden)?.id ?? null)
  const [writeOpen, setWriteOpen] = useState(false)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyEntries, setHistoryEntries] = useState(initialSnapshot.history)
  const currentRole = initialRole
  const currentUser = user
  const [loadState, setLoadState] = useState(hasCachedSnapshot ? "ready" : "loading")
  const [loadError, setLoadError] = useState("")
  const [mutationBusy, setMutationBusy] = useState(false)
  const [failureMessage, setFailureMessage] = useState("")
  const mutationBusyRef = useRef(false)
  const [detailError, setDetailError] = useState("")
  const [detailRetry, setDetailRetry] = useState(0)
  const [liveMessage, setLiveMessage] = useState("")
  const liveTimerRef = useRef(null)
  const writeReturnFocusRef = useRef(null)
  const pendingQuestionIdRef = useRef(initialQuestionId)

  const filteredPosts = useMemo(() => filterPosts(posts, statusFilter), [posts, statusFilter])
  const activePosts = useMemo(() => posts.filter((post) => !post.hidden), [posts])
  const hiddenPosts = useMemo(() => posts.filter((post) => post.hidden), [posts])
  const hiddenMessages = useMemo(() => posts.flatMap((post) => post.messages.filter((message) => message.hidden).map((message) => ({ post, message }))), [posts])
  const selectedPost = posts.find((post) => post.id === selectedId)
  const unreadCount = notifications.filter((item) => !item.read).length

  const applySnapshot = useCallback((snapshot) => {
    const nextPosts = Array.isArray(snapshot?.posts) ? snapshot.posts : []
    setPosts(nextPosts)
    setNotifications(Array.isArray(snapshot?.notifications) ? snapshot.notifications : [])
    setHistoryEntries(Array.isArray(snapshot?.history) ? snapshot.history : [])
    setSelectedId((current) => current && nextPosts.some((post) => post.id === current) ? current : nextPosts.find((post) => !post.hidden)?.id ?? null)
  }, [])

  const loadSnapshot = useCallback(async ({ force = false } = {}) => {
    const cached = qnaRepository.read()
    if (!cached.posts.length && !cached.notifications.length) setLoadState("loading")
    setLoadError("")
    try {
      const snapshot = await qnaRepository.getSnapshot({ force })
      applySnapshot(snapshot)
      if (pendingQuestionIdRef.current) {
        const questionId = pendingQuestionIdRef.current
        pendingQuestionIdRef.current = null
        const linkedPost = snapshot.posts.find(post => String(post.questionId) === questionId && !post.hidden)
        if (linkedPost) {
          setSelectedId(linkedPost.id)
          setView("detail")
        } else {
          setFailureMessage("The linked post was not found or has been deleted.")
        }
      }
      setLoadState("ready")
    } catch (error) {
      setLoadError(error.message ?? "Unable to load VOE DB data.")
      setLoadState("error")
    }
  }, [applySnapshot])

  useEffect(() => {
    if (view !== "detail" || !selectedPost || selectedPost.detailLoaded !== false) return
    let cancelled = false
    setDetailError("")
    void qnaRepository.getQuestion(selectedPost.questionId).then((snapshot) => {
      if (!cancelled) applySnapshot(snapshot)
    }).catch((error) => { if (!cancelled) setDetailError(error.message ?? "Unable to load the question.") })
    return () => { cancelled = true }
  }, [view, selectedPost, currentRole, detailRetry, applySnapshot])

  useEffect(() => { void loadSnapshot({ force: true }) }, [currentRole, currentUser.userId, loadSnapshot])

  useEffect(() => () => window.clearTimeout(liveTimerRef.current), [])

  const announce = (message) => {
    setLiveMessage(message)
    window.clearTimeout(liveTimerRef.current)
    liveTimerRef.current = window.setTimeout(() => setLiveMessage(""), 2800)
  }

  const navigate = (nextView) => {
    setView(nextView)
    window.requestAnimationFrame(() => document.querySelector("#qna-main")?.focus())
  }

  const selectPost = (id) => {
    setSelectedId(id)
    navigate("detail")
    const post = posts.find((item) => item.id === id)
    if (post) {
      void qnaRepository.updateQuestion(post.questionId, { operation: "view" }).then(applySnapshot).catch(() => {})
    }
  }

  const runMutation = async (action, successMessage, afterSuccess) => {
    if (mutationBusyRef.current) return false
    mutationBusyRef.current = true
    setMutationBusy(true)
    try {
      const snapshot = await action()
      applySnapshot(snapshot)
      if (successMessage) announce(successMessage)
      afterSuccess?.(snapshot)
      return true
    } catch (error) {
      setFailureMessage(qnaFailureMessage(error))
      return false
    } finally {
      mutationBusyRef.current = false
      setMutationBusy(false)
    }
  }

  const createPost = async (draft) => {
    const succeeded = await runMutation(
      () => qnaRepository.createQuestion({ title: draft.title, category: draft.category, bodyHtml: draft.content }),
      "New question posted.",
      (snapshot) => {
        const created = snapshot.posts.find((post) => post.authorUserId === currentUser.userId && post.title === draft.title)
        if (created) setSelectedId(created.id)
        setWriteOpen(false)
        setView("detail")
      },
    )
    return succeeded
  }

  const openNotification = async (item) => {
    await runMutation(() => qnaRepository.markNotificationRead(item.id), "", () => selectPost(item.postId))
  }

  if (loadState === "loading") return <div className="grid h-full place-items-center bg-[#f5f5f7] text-[13px] text-[#55555a]" role="status">Loading VOE DB data…</div>
  if (loadState === "error") return <div className="grid h-full place-items-center bg-[#f5f5f7] px-8 text-center"><div><strong className="block text-[15px]">Unable to load VOE.</strong><p className="mt-2 text-[12px] text-[#6e6e73]">{loadError}</p><Button className="mt-5" onClick={loadSnapshot}>Try again</Button></div></div>

  return (
    <div className="qna-scope h-full text-[#1d1d1f] antialiased" aria-busy={mutationBusy}>
      <QnaTopBar onHome={() => navigateHome("/")} view={view} unreadCount={unreadCount} onNavigate={navigate} role={currentRole} deletedCount={hiddenPosts.length + hiddenMessages.length} onOpenDeleted={() => setRecoveryOpen(true)} onOpenHistory={() => { setHistoryOpen(true); void loadSnapshot() }} />
      {view === "list" ? <PostListView posts={filteredPosts} allPosts={activePosts} statusFilter={statusFilter} setStatusFilter={setStatusFilter} onSelect={selectPost} onWrite={(event) => { writeReturnFocusRef.current = event.currentTarget; setWriteOpen(true) }} /> : null}
      {view === "detail" && selectedPost?.detailLoaded === false ? <main id="qna-main" tabIndex="-1" className="grid h-[calc(100%_-_66px)] place-items-center"><div role="status" className="grid justify-items-center gap-3">{detailError ? <><p>{detailError}</p><Button onClick={() => setDetailRetry((value) => value + 1)}>Try again</Button></> : <><LoaderCircle className="size-5 animate-spin" /><p>Loading the question…</p></>}<Button variant="ghost" onClick={() => navigate("list")}>Back to list</Button></div></main> : view === "detail" ? <PostDetailView post={selectedPost} onBack={() => navigate("list")} onMutate={runMutation} currentRole={currentRole} currentUser={currentUser} busy={mutationBusy} onFailure={setFailureMessage} /> : null}
      {view === "notifications" ? <NotificationsView notifications={notifications} onReadAll={() => runMutation(() => qnaRepository.markAllNotificationsRead(), "All notifications marked as read.")} onOpenPost={openNotification} /> : null}
      <WriteQuestionDialog onFailure={setFailureMessage} busy={mutationBusy} open={writeOpen} onOpenChange={setWriteOpen} onSubmit={createPost} returnFocusRef={writeReturnFocusRef} />
      <Dialog open={recoveryOpen} onOpenChange={setRecoveryOpen}><DialogContent className="w-[min(720px,calc(100vw-64px))]"><header className="border-b border-[#e0e0e0] px-7 py-5"><DialogTitle className="text-[18px] font-[680]">VOE deleted items</DialogTitle><DialogDescription className="mt-1 text-[11px] text-[#6e6e73]">Deleted questions, replies and comments are not permanently removed; a master can restore them.</DialogDescription></header><div className="grid max-h-[440px] gap-2 overflow-y-auto px-7 py-6">{hiddenPosts.map((post) => <article key={post.id} className="flex items-center gap-3 rounded-[9px] border border-[#e0e0e0] bg-[#fafafc] p-4"><span className="min-w-0 flex-1"><Badge variant="muted">Question</Badge><strong className="mt-1 block truncate text-[12px]">{post.title}</strong><small className="mt-1 block text-[10px] text-[#6e6e73]">{formatDateTime(post.hiddenAt)} · <span>Deleted by</span> {post.hiddenBy}</small></span><Button type="button" size="sm" variant="outline" onClick={() => runMutation(() => qnaRepository.updateQuestion(post.questionId, { operation: "restore" }), "Question restored.")}><ArchiveRestore className="size-3.5" />Restore</Button></article>)}{hiddenMessages.map(({ post, message }) => <article key={`${post.id}-${message.id}`} className="flex items-center gap-3 rounded-[9px] border border-[#e0e0e0] bg-[#fafafc] p-4"><span className="min-w-0 flex-1"><Badge variant="muted">Reply · comment</Badge><strong className="mt-1 block truncate text-[12px]">{post.title}</strong><small className="mt-1 block truncate text-[10px] text-[#6e6e73]">{message.author} · {message.body}</small></span><Button type="button" size="sm" variant="outline" onClick={() => runMutation(() => qnaRepository.updateMessage(post.questionId, message.messageId, { operation: "restore" }), "Reply restored.")}><ArchiveRestore className="size-3.5" />Restore</Button></article>)}{!hiddenPosts.length && !hiddenMessages.length ? <p className="py-12 text-center text-[12px] text-[#6e6e73]">No deleted VOE items.</p> : null}</div></DialogContent></Dialog>
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}><DialogContent className="w-[min(720px,calc(100vw-64px))]"><header className="border-b border-[#e0e0e0] px-7 py-5"><DialogTitle className="text-[18px] font-[680]">VOE change history</DialogTitle><DialogDescription className="mt-1 text-[12px] text-[#6e6e73]">Shows question, reply and status change history recorded in the DB.</DialogDescription></header><div className="grid max-h-[440px] gap-2 overflow-y-auto px-7 py-6">{historyEntries.length ? historyEntries.map((entry) => <article key={entry.id} className="flex items-center gap-3 rounded-[9px] border border-[#e0e0e0] bg-[#fafafc] p-4"><span className="min-w-0 flex-1"><strong className="block truncate text-[12px]">{entry.targetName}</strong><small className="mt-1 block text-[10px] text-[#6e6e73]">{formatDateTime(entry.occurredAt)} · {entry.actor}{entry.detail ? <> · {STATUS[entry.detail]?.label ?? entry.detail}</> : null}</small></span><Badge variant="muted">{ACTION_LABELS[entry.action] ?? entry.action}</Badge></article>) : <p className="py-12 text-center text-[12px] text-[#6e6e73]">No change history yet.</p>}</div></DialogContent></Dialog>
      <Dialog open={Boolean(failureMessage)} onOpenChange={(open) => { if (!open) setFailureMessage("") }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[150] bg-black/35" />
          <DialogPrimitive.Content role="alertdialog" className="spider-app-theme fixed left-1/2 top-1/2 z-[151] w-[min(480px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-[20px] border border-[#d2d2d7] bg-white p-6 text-[#1d1d1f] shadow-xl focus:outline-none" onInteractOutside={(event) => event.preventDefault()}>
            <DialogTitle className="text-[18px] font-semibold">Save notice</DialogTitle>
            <DialogDescription className="mt-3 text-[14px] leading-6 text-[#55555a]">{failureMessage}</DialogDescription>
            <p className="mt-3 text-[13px] text-[#6e6e73]">Your draft has been kept.</p>
            <div className="mt-5 flex justify-end"><Button onClick={() => setFailureMessage("")}>OK</Button></div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </Dialog>
      <div className={cn("pointer-events-none fixed bottom-7 left-1/2 z-[130] -translate-x-1/2 rounded-[9px] bg-[#1d1d1f] px-4 py-2.5 text-[12px] font-medium text-white shadow-xl transition", liveMessage ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0")} role="status" aria-live="polite" aria-atomic="true">{liveMessage}</div>
    </div>
  )
}
