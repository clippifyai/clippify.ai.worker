import { spawn } from "child_process"
import { writeFile, unlink } from "fs/promises"

export interface CaptionWord {
  text: string
  start: number
  end: number
}

const EMOJI_MAP: Record<string, string> = {
  money: "💰",
  cash: "💵",
  rich: "🤑",
  dollar: "💲",
  love: "❤️",
  heart: "💖",
  like: "👍",
  fire: "🔥",
  hot: "🥵",
  happy: "😊",
  smile: "🙂",
  joy: "😂",
  sad: "😢",
  cry: "😭",
  angry: "Vk",
  mad: "😡",
  scared: "😱",
  fear: "😨",
  shock: "🤯",
  wow: "😮",
  cool: "😎",
  fast: "⚡",
  speed: "🚀",
  stop: "🛑",
  wait: "✋",
  time: "⏰",
  clock: "🕰️",
  idea: "💡",
  think: "🤔",
  brain: "🧠",
  smart: "🤓",
  strong: "💪",
  power: "🔋",
  win: "🏆",
  success: "🌟",
  fail: "❌",
  lose: "👎",
  yes: "✅",
  no: "🚫",
  question: "❓",
  why: "🤷",
  home: "🏠",
  house: "🏡",
  car: "🚗",
  drive: "🚘",
  food: "🍔",
  eat: "🍽️",
  drink: "🥤",
  water: "💧",
  sleep: "😴",
  dream: "💭",
  work: "💼",
  job: "👔",
  play: "🎮",
  game: "🎲",
  music: "🎵",
  song: "🎤",
  video: "📹",
  movie: "🎬",
  phone: "📱",
  call: "📞",
  computer: "💻",
  code: "👨‍💻",
  ai: "🤖",
  robot: "🦾",
  future: "🔮",
  world: "🌍",
  earth: "🌎",
  life: "🌱",
  death: "💀",
  god: "🙏",
  pray: "📿",
}

export interface CaptionStyle {
  fontFamily: string
  fontSize: number
  fontColor: string
  backgroundColor?: string
  outlineColor?: string
  outlineWidth?: number
  position: "top" | "center" | "bottom"
  animation: "none" | "pop" | "fade" | "slide"
  wordsPerLine: number
}

export const CAPTION_STYLES: Record<string, CaptionStyle> = {
  modern: {
    fontFamily: "Montserrat",
    fontSize: 16,
    fontColor: "#FFFFFF",
    backgroundColor: "#000000",
    outlineColor: "#000000",
    outlineWidth: 2,
    position: "center",
    animation: "pop",
    wordsPerLine: 3,
  },
  hormozi: {
    fontFamily: "Anton",
    fontSize: 24,
    fontColor: "#FFFF00",
    outlineColor: "#000000",
    outlineWidth: 3,
    position: "center",
    animation: "pop",
    wordsPerLine: 2,
  },
  mrbeast: {
    fontFamily: "Bangers",
    fontSize: 22,
    fontColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidth: 4,
    position: "center",
    animation: "pop",
    wordsPerLine: 3,
  },
  bold: {
    fontFamily: "Roboto",
    fontSize: 18,
    fontColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidth: 2,
    position: "center",
    animation: "none",
    wordsPerLine: 3,
  },
  minimal: {
    fontFamily: "Lato",
    fontSize: 14,
    fontColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidth: 1,
    position: "bottom",
    animation: "fade",
    wordsPerLine: 4,
  },
}

export async function renderCaptions(
  inputVideoPath: string,
  outputVideoPath: string,
  captions: CaptionWord[],
  styleName = "modern",
): Promise<string> {
  const style = CAPTION_STYLES[styleName.toLowerCase()] || CAPTION_STYLES.modern

  const enrichedCaptions = captions.map((c) => {
    const lowerText = c.text.toLowerCase().replace(/[^a-z]/g, "")
    if (EMOJI_MAP[lowerText]) {
      return { ...c, text: `${c.text} ${EMOJI_MAP[lowerText]}` }
    }
    return c
  })

  const assContent = generateASSSubtitles(enrichedCaptions, style)
  const assPath = inputVideoPath.replace(".mp4", ".ass")
  await writeFile(assPath, assContent)

  return new Promise((resolve, reject) => {
    const watermarkText = "vids to viral clips with clippify.ai"
    const watermarkFilter = `drawtext=text='${watermarkText}':fontcolor=white@0.5:fontsize=14:x=(w-text_w)/2:y=10`

    const ffmpegArgs = [
      "-i",
      inputVideoPath,
      "-vf",
      `ass=${assPath},${watermarkFilter}`,
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-c:a",
      "copy",
      "-y",
      outputVideoPath,
    ]

    console.log("[v0] Rendering captions with FFmpeg...")
    const ffmpegProcess = spawn("ffmpeg", ffmpegArgs)

    ffmpegProcess.on("close", async (code) => {
      await unlink(assPath).catch(() => {})
      if (code === 0) resolve(outputVideoPath)
      else reject(new Error(`FFmpeg exited with code ${code}`))
    })
  })
}

function generateASSSubtitles(captions: CaptionWord[], style: CaptionStyle): string {
  // ... existing ASS generation logic (simplified for brevity) ...
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 360
PlayResY: 640

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.fontFamily},${style.fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${style.outlineWidth},0,2,10,10,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${captions.map((c) => `Dialogue: 0,${formatTime(c.start)},${formatTime(c.end)},Default,,0,0,0,,${c.text}`).join("\n")}
`
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const cs = Math.floor((seconds % 1) * 100)
  return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}.${cs.toString().padStart(2, "0")}`
}
