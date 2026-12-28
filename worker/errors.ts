const STATUS = {
  "not-found": 404,
  "server-error": 500,
}

export type ErrorCode = keyof typeof STATUS

/** Every error the API answers with: its code as JSON, with the status that belongs to it. */
export const errorAnswer = (code: ErrorCode) =>
  Response.json({ error: code }, { status: STATUS[code] })
