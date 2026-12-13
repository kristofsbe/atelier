// MCP returns a single PNG. Decode representative frames from the local GIF in
// Chrome so a worker can see the movement, even for long, slow animations.
export const GIF_PREVIEW = `(async () => {
  const data = await (await fetch(location.href)).arrayBuffer()
  const decoder = new ImageDecoder({ type: "image/gif", data })
  try {
    await decoder.tracks.ready
    const frames = decoder.tracks.selectedTrack.frameCount
    const count = Math.min(4, frames)
    const canvas = document.createElement("canvas")
    let width, height
    for (let i = 0; i < count; i++) {
      const frameIndex = Math.floor(i * frames / count)
      const { image } = await decoder.decode({ frameIndex })
      try {
        if (i === 0) {
          const scale = Math.min(1, (count > 1 ? 720 : 1440) / Math.max(image.displayWidth, image.displayHeight))
          width = Math.max(1, Math.round(image.displayWidth * scale))
          height = Math.max(1, Math.round(image.displayHeight * scale))
          canvas.width = width * Math.min(count, 2)
          canvas.height = height * Math.ceil(count / 2)
        }
        canvas.getContext("2d").drawImage(image, (i % 2) * width, Math.floor(i / 2) * height, width, height)
      } finally {
        image.close()
      }
    }
    return canvas.toDataURL("image/png").split(",")[1]
  } finally {
    decoder.close()
  }
})()`
