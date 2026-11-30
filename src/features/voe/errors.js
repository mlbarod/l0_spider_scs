import { QNA_SIZE_MESSAGE } from "./limits.mjs"

export function qnaFailureMessage(error) {
  if (error?.status === 413 || error?.code === "BODY_TOO_LARGE") return QNA_SIZE_MESSAGE
  if (error?.status === 401 || error?.code === "AUTHENTICATION_REDIRECT") return "Unable to identify the current user, so the post cannot be saved. Copy your draft, then reload the page."
  if (error?.status === 403) return "You do not have permission to save this content. Ask the administrator to check your access."
  if (error?.status === 404) return "The post was deleted or is no longer available. Keep your draft, then check the post in the list."
  if (error?.status === 409) return "Another user changed this content. Keep your draft, then check the latest post."
  if (error?.status === 429) return "Too many requests right now, so the post cannot be saved. Try again shortly."
  if (error?.code === "VALIDATION_FAILED" && typeof error.message === "string") return error.message
  if (error?.status === 400 || error?.status === 422) return "Some of the content cannot be saved. Check the title and body."
  if (error?.code === "NETWORK_ERROR" || error?.code === "INVALID_RESPONSE" || [408, 502, 504].includes(error?.status)) return "No response from the server, so it is unclear whether the post was saved. Check your connection, and check the list first to avoid posting twice."
  if (error?.status >= 500) return "A temporary server problem prevented saving. Try again shortly. If the problem continues, contact the administrator."
  return "Unable to confirm the save result. Keep your draft, then check the list. If the problem continues, contact the administrator."
}
