import { createCanvas, Image } from "@napi-rs/canvas"
import { readFileSync } from "node:fs"
import qrcode from "qrcode-generator"

export function repositoryQR() {
  const qr = qrcode(0, "H")
  qr.addData("https://getlinkbunny.com/ai-wrap?utm_source=ai-wrap&utm_medium=qr")
  qr.make()

  const modulePixels = 3
  const quietModules = 4
  const modules = qr.getModuleCount()
  const size = (modules + quietModules * 2) * modulePixels
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, size, size)

  ctx.fillStyle = "#11221a"
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + quietModules) * modulePixels, (row + quietModules) * modulePixels, modulePixels, modulePixels)
      }
    }
  }

  // Official mark from https://getlinkbunny.com/linkbunny-logo.png.
  const logo = new Image()
  logo.src = readFileSync(new URL("../../assets/linkbunny-logo.png", import.meta.url))
  const logoPixels = 7 * modulePixels
  const inset = (size - logoPixels) / 2
  ctx.drawImage(logo, inset, inset, logoPixels, logoPixels)
  return canvas
}
