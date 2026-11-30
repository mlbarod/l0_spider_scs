export const getRoleOption = (role) => ({ label: role === "master" ? "Master" : "General user" })
export const getRolePolicy = (role) => ({ canChangeQnaStatus: role === "master", canMarkFinalAnswer: role === "master" })
