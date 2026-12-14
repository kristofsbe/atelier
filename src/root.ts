import path from "node:path"

/** The Atelier install folder (works from src/ and from dist/). */
export const packageRoot = path.resolve(import.meta.dirname, "..")
export const templatesDir = path.join(packageRoot, "src", "templates")
export const canvasDistDir = path.join(
  process.env.ATELIER_TEST_DIST ?? path.join(packageRoot, "dist"),
  "canvas",
)
