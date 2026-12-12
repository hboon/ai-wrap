import { file } from "bun"
import { join, normalize } from "node:path"

const publicDir = join(import.meta.dir, "public")
const port = Number(process.env.AI_WRAP_SITE_PORT ?? 4620)

function headersFor(path: string, rules: string): Headers {
  const headers = new Headers()
  let applies = false
  for (const line of rules.split("\n")) {
    if (!line.trim()) continue
    if (!line.startsWith(" ")) {
      const pattern = line.trim()
      applies = pattern === "/*" || (pattern.endsWith("/*") && path.startsWith(pattern.slice(0, -1)))
      continue
    }
    if (!applies) continue
    const separator = line.indexOf(":")
    headers.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
  }
  return headers
}

const rules = await file(join(publicDir, "_headers")).text()

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    let path: string
    try {
      path = decodeURIComponent(new URL(request.url).pathname)
    } catch {
      return new Response("Bad request", { status: 400 })
    }
    const relative = normalize(path.endsWith("/") ? `${path}index.html` : path)
    if (relative.includes("..") || relative.split("/").pop() === "_headers") return new Response("Not found", { status: 404 })
    const candidate = file(join(publicDir, relative))
    const headers = headersFor(path, rules)
    if (await candidate.exists()) return new Response(candidate, { headers })
    return new Response(file(join(publicDir, "404.html")), { status: 404, headers })
  },
})

console.log(`AI Wrap site preview: http://${server.hostname}:${server.port}/`)
