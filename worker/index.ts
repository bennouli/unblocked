import { env } from "cloudflare:workers"

import { createApp } from "./app"
import { cleanUp } from "./cleanup"

const { fetch } = createApp(env)

export default {
  fetch,
  scheduled: ({ scheduledTime }, { DB }) => cleanUp(DB, scheduledTime),
} satisfies ExportedHandler<Cloudflare.Env>
