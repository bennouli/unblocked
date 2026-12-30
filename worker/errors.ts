import { ERROR_STATUS, type ErrorCode } from "../shared/protocol"

/** Every error the Worker itself answers with: its code as JSON, with the status that belongs to it. */
export const errorAnswer = (code: ErrorCode) =>
  Response.json({ error: code }, { status: ERROR_STATUS[code] })
