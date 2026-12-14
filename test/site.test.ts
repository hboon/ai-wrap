import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"

const root = join(import.meta.dir, "..")
const publicDir = join(root, "site", "public")
const html = readFileSync(join(publicDir, "index.html"), "utf8")
const cliSource = readFileSync(join(root, "src", "cli.ts"), "utf8")
const acceptedPosterSHA256 = "4297203489256053879ec5430eeaa50aa4a9f6f37ef236d2e12539b77f429c04"

function attr(name: string, source = html): string[] {
  return [...source.matchAll(new RegExp(`\\s${name}="([^"]*)"`, "g"))].map((match) => match[1])
}

function meta(key: string): string | undefined {
  const match = html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`))
  return match?.[1]
}

function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function decode(text: string): string {
  return text.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
}

describe("ai-wrap.com site", () => {
  test("Clicky counts only production visits and excludes custom URL data", () => {
    const source = readFileSync(join(publicDir, "site.js"), "utf8")
    const loader = html.match(/<script [^>]*src="\/site\.js"[^>]*>/g) ?? []
    expect(loader).toHaveLength(1)
    const [clickyId] = attr("data-clicky-id", loader[0])
    function visit(url: string, referrer = "") {
      const scripts: unknown[] = []
      const window = {}
      const document = {
        referrer,
        currentScript: { dataset: { clickyId } },
        querySelectorAll: () => [],
        createElement: () => ({ dataset: {} }),
        head: { appendChild: (script: unknown) => scripts.push(script) },
      }
      runInNewContext(source, { document, window, URL, location: new URL(url) })
      return { scripts, window }
    }

    const home = "https://ai-wrap.com/"
    const page = visit(home + "?source=synthetic#privacy", "https://example.org/")
    expect(page.scripts).toEqual([
      { async: true, dataset: { id: "101516136" }, src: "https://static.getclicky.com/js" },
    ])
    expect(page.window).toMatchObject({
      clicky_custom: { href: "/", cookies_disable: 1, sticky_data_disable: 1, outbound_disable: 1, heatmap_disable: 1 },
    })
    for (const url of [
      "http://127.0.0.1:4620/",
      "https://preview.pages.dev/",
      home + "missing",
      home + "?utm_custom[email]=synthetic",
      home + "#utm_campaign=synthetic",
      home + "#_heatmap",
    ])
      expect(visit(url).scripts).toEqual([])
    expect(visit(home).scripts).toEqual(page.scripts)
    expect(visit(home, "https://example.org/invite/private-token").scripts).toEqual([])
    expect(visit(home, "https://example.org/?private=value").scripts).toEqual([])
  })

  test("Clicky permissions are limited to the script and collection paths", () => {
    const headers = readFileSync(join(publicDir, "_headers"), "utf8")
    expect(headers).toContain("script-src 'self' https://static.getclicky.com/js;")
    expect(headers).toContain("connect-src https://in.getclicky.com/in.php;")
    expect(headers).toContain("img-src 'self';")
    expect(headers).not.toMatch(/unsafe-|\*\.getclicky|cloudflareinsights/)
  })

  test("supported tools, options and the rate-table date match the CLI", async () => {
    const { PRICE_AS_OF } = await import("../src/pricing.ts")
    const date = new Date(`${PRICE_AS_OF}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    expect(html).toContain(`(dated ${date})`)
    expect(meta("description")).toContain("Claude Code, Codex and Antigravity")
    for (const option of ["--antigravity-root", "--no-antigravity"]) {
      expect(html).toContain(option)
      expect(cliSource).toContain(`"${option.slice(2)}"`)
    }
  })

  test("title, description and canonical fit the search plan", () => {
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ""
    const description = meta("description") ?? ""
    expect(title).toBe("AI Wrap: Claude Code and Codex year in review video")
    expect(title.length).toBeGreaterThanOrEqual(30)
    expect(title.length).toBeLessThanOrEqual(60)
    expect(description.length).toBeGreaterThanOrEqual(110)
    expect(description.length).toBeLessThanOrEqual(160)
    expect(html).toContain('<link rel="canonical" href="https://ai-wrap.com/">')
    expect(meta("og:url")).toBe("https://ai-wrap.com/")
  })

  test("social image is the 1200x630 card served by this site", () => {
    expect(meta("og:image")).toBe("https://ai-wrap.com/media/og.png")
    expect(meta("twitter:image")).toBe("https://ai-wrap.com/media/og.png")
    expect(pngSize(join(publicDir, "media", "og.png"))).toEqual({ width: 1200, height: 630 })
  })

  test("existing QR codes and maker attribution link to their respective LinkBunny pages", () => {
    const qr = html.match(/<p>The QR code.*?<\/p>/s)?.[0] ?? ""
    expect(attr("href", qr)).toContain("https://getlinkbunny.com/ai-wrap")
    expect(decode(qr)).toContain("the AI Wrap page on LinkBunny")
    const maker = html.match(/<p class="maker">.*?<\/p>/s)?.[0] ?? ""
    expect(attr("href", maker)).toContain("https://getlinkbunny.com/")
    expect(attr("src", maker)).toContain("/media/linkbunny-logo-96.png")
    expect(decode(maker)).toContain("Made by Boon, who also makes LinkBunny")
  })

  test("the site uses the accepted public poster without a disclaimer", () => {
    const poster = readFileSync(join(publicDir, "media", "sample-poster.png"))
    expect(createHash("sha256").update(poster).digest("hex")).toBe(acceptedPosterSHA256)
    expect(html).not.toMatch(/sample poster\.|the numbers are made up/i)
  })

  for (const page of ["index.html", "404.html"]) {
    test(`${page} uses the AI Wrap favicon and touch icon`, () => {
      const source = readFileSync(join(publicDir, page), "utf8")
      const icons = source.match(/<link rel="icon"[^>]*>/g) ?? []
      expect(attr("href", icons.join(""))).toEqual(expect.arrayContaining(["/favicon.svg", "/favicon.ico"]))
      expect(source).toMatch(/<link rel="apple-touch-icon"[^>]*href="\/apple-touch-icon\.png"/)
      expect(pngSize(join(publicDir, "apple-touch-icon.png"))).toEqual({ width: 180, height: 180 })
    })

    test(`${page} references only local assets in its markup, and they exist`, () => {
      const source = readFileSync(join(publicDir, page), "utf8")
      const loaded = [...attr("src", source), ...attr("srcset", source), ...[...source.matchAll(/<link [^>]*href="([^"]*)"/g)].map((match) => match[1])]
      for (const url of loaded) {
        if (url.startsWith("https://ai-wrap.com/")) continue
        expect(url.startsWith("/")).toBe(true)
        expect(existsSync(join(publicDir, url))).toBe(true)
      }
      for (const href of attr("href", source).filter((value) => value.startsWith("/") && value !== "/")) {
        expect(existsSync(join(publicDir, href))).toBe(true)
      }
    })
  }

  test("files the stylesheet loads exist", () => {
    const css = readFileSync(join(publicDir, "styles.css"), "utf8")
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1])
    expect(urls.length).toBe(4)
    for (const url of urls) expect(existsSync(join(publicDir, url))).toBe(true)
  })

  test("in-page anchors point at existing ids", () => {
    const ids = new Set(attr("id"))
    for (const href of attr("href").filter((value) => value.startsWith("#"))) expect(ids.has(href.slice(1))).toBe(true)
  })

  test("every option on the page exists in the CLI help", () => {
    const options = new Set([...decode(html).matchAll(/(?<![\w-])(--[a-z][a-z-]*|-o)(?![\w-])/g)].map((match) => match[1]))
    expect(options.size).toBeGreaterThan(10)
    const parsed = cliSource.slice(cliSource.indexOf("parseArgs({"), cliSource.indexOf("}).values"))
    for (const option of options) {
      expect(cliSource).toMatch(new RegExp(`^\\s+(-\\w, )?${option}\\b`, "m"))
      const definition = option === "-o" ? 'short: "o"' : option.slice(2)
      expect(parsed).toContain(definition.includes(":") ? definition : `${/-/.test(definition) ? `"${definition}"` : definition}:`)
    }
  })

  test("copy buttons copy the command shown next to them", () => {
    const blocks = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>\s*<button type="button" class="copy" aria-live="polite" data-copy="([^"]*)">/g)]
    expect(blocks.length).toBe(3)
    for (const [, shown, copied] of blocks) expect(decode(shown).replace(/^\$ /, "")).toBe(copied)
  })

  test("requirements follow the render command and match the CLI", () => {
    const render = html.indexOf('data-copy="npx @hboon/ai-wrap">')
    const requirements = html.match(/<div class="requirements">[\s\S]*?<\/div>/)?.[0] ?? ""
    expect(render).toBeGreaterThan(0)
    expect(html.indexOf(requirements)).toBeGreaterThan(render)
    expect(html.indexOf(requirements)).toBeLessThan(html.indexOf("<h3>Share it</h3>"))
    const text = decode(requirements)
    expect(text).toContain("exits with code 3")
    expect(cliSource).toContain("3 poster and text written but no")
    expect(text).toContain("Node.js 22.15 or newer")
    expect(text).toContain("Node 20 and older Node 22 releases still run but skip compressed Codex logs (.jsonl.zst)")
    expect(cliSource).toContain("Use Node 22.15 or newer.")
    expect(text).toContain("Tested on Apple silicon macOS.")
  })

  test("the npm package does not ship the site", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    expect(pkg.files.some((entry: string) => entry.startsWith("site"))).toBe(false)
  })
})
