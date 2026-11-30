// 저장값은 l0_spider VOE와 같은 한국어 값을 유지하고, 화면 표시만 영어 원문(i18n 키)으로 바꾼다.
export const CATEGORIES = ["L0 SPIDER", "L1 SPIDER", "L3 SPIDER", "Defect SPIDER", "기타"]
// 새로 선택할 수 있는 카테고리. L3 SPIDER는 기존 글 표시용으로만 유지한다.
export const SELECTABLE_CATEGORIES = CATEGORIES.filter((category) => category !== "L3 SPIDER")
const CATEGORY_LABELS = { 기타: "Other" }
export const categoryLabel = (category) => {
  const value = CATEGORIES.includes(category) ? category : "기타"
  return CATEGORY_LABELS[value] ?? value
}

export const STATUS = {
  waiting: { label: "Awaiting reply", variant: "amber" },
  active: { label: "Reply in progress", variant: "blue" },
  completed: { label: "Answered", variant: "default" },
}

export const MESSAGE_ROLE_LABELS = { 질문자: "Questioner", "답변·댓글": "Reply · comment" }

// scripts/voe_board.py ACTIONS 표시값 → 화면 문구
export const ACTION_LABELS = {
  "질문 등록": "Question posted",
  "질문 수정": "Edit question",
  "질문 삭제": "Delete question",
  "질문 복구": "Restore question",
  "상태 변경": "Status change",
  "최종 답변 지정": "Final answer selected",
  "답변 등록": "Post reply",
  "답변 수정": "Edit reply",
  "답변 삭제": "Delete reply",
  "답변 복구": "Restore reply",
}

export function filterPosts(posts, status = "all") {
  return posts.filter((post) => !post.hidden && (status === "all" || post.status === status))
}
