import express from "express"
import Bull from "bull"
import { createClient } from "@supabase/supabase-js"
import { AssemblyAI } from "assemblyai"
import YTDlpWrap from "yt-dlp-wrap"
import { put } from "@vercel/blob"
import { spawn } from "child_process"
import { writeFile, unlink, mkdir, readFile } from "fs/promises"
import { existsSync } from "fs"
import path from "path"
import dotenv from "dotenv"
import { renderCaptions, type CaptionWord } from "./caption-renderer" // Import local caption renderer

dotenv.config()

const app = express()

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*")
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  res.header("Access-Control-Allow-Headers", "Content-Type")
  if (req.method === "OPTIONS") {
    return res.sendStatus(200)
  }
  next()
})

app.use(express.json())

const requiredEnvVars = [
  "REDIS_URL",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ASSEMBLYAI_API_KEY",
  "XAI_API_KEY",
  "BLOB_READ_WRITE_TOKEN",
]

const missingVars = requiredEnvVars.filter((varName) => !process.env[varName])

if (missingVars.length > 0) {
  console.error("\n❌ MISSING ENVIRONMENT VARIABLES:")
  console.error("Please add these in Railway Variables tab:")
  missingVars.forEach((varName) => {
    console.error(`  - ${varName}`)
  })
  console.error("\nServer cannot start without these variables.\n")
  // Don't exit in dev, just warn
  if (process.env.NODE_ENV === "production") {
    process.exit(1)
  }
}

// Environment variables
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379"
const SUPABASE_URL = process.env.SUPABASE_URL!
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!
const ASSEMBLYAI_API_KEY = process.env.ASSEMBLYAI_API_KEY!
const XAI_API_KEY = process.env.XAI_API_KEY!
const BLOB_READ_WRITE_TOKEN = process.env.BLOB_READ_WRITE_TOKEN!

console.log("[v0] ✅ Worker starting...")

// Initialize clients
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
const assemblyClient = new AssemblyAI({ apiKey: ASSEMBLYAI_API_KEY })
const ytDlp = new YTDlpWrap()

// Create queue
const videoQueue = new Bull("video-processing", REDIS_URL, {
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 100,
  },
})

async function extractClip(
  inputPath: string,
  startTime: number,
  endTime: number,
  outputPath: string,
  faceData: any, // Changed from cropX: number to faceData object
): Promise<string> {
  return new Promise((resolve, reject) => {
    const duration = endTime - startTime
    const videoWidth = 1920 // Assuming 1080p input
    const videoHeight = 1080

    // Target dimensions for 9:16
    const targetW = 1080
    const targetH = 1920

    let filterComplex = ""

    if (faceData.mode === "split") {
      // SPLIT SCREEN MODE
      // Top Box: Speaker 1 (Left), Bottom Box: Speaker 2 (Right)
      // We need to crop two 1080x960 boxes and stack them

      const halfH = targetH / 2 // 960

      // Calculate crop X for left speaker (Top)
      const leftSpeakerX = faceData.speakers[0].x
      let cropX1 = leftSpeakerX - targetW / 2
      cropX1 = Math.max(0, Math.min(cropX1, videoWidth - targetW))

      // Calculate crop X for right speaker (Bottom)
      const rightSpeakerX = faceData.speakers[1].x
      let cropX2 = rightSpeakerX - targetW / 2
      cropX2 = Math.max(0, Math.min(cropX2, videoWidth - targetW))

      // FFmpeg filter: Crop two inputs and vstack them
      // Note: We scale the height to fit half the screen if needed, but usually we just crop
      // To fill 9:16, each half is 1080x960 (approx 1:1 aspect ratio)
      // Source is 16:9 (1920x1080).
      // We crop 1080x1080 from source? No, source height is only 1080.
      // So we crop 960h from 1080h source.

      filterComplex = `[0:v]crop=${targetW}:${halfH}:${cropX1}:(in_h-${halfH})/2[top];[0:v]crop=${targetW}:${halfH}:${cropX2}:(in_h-${halfH})/2[bottom];[top][bottom]vstack=inputs=2[v]`
    } else {
      // SINGLE SPEAKER MODE
      // Add "Slow Zoom" effect for retention
      // Zoom from 1.0 to 1.1 over the duration of the clip

      const targetWidth = (1080 * 9) / 16 // ~607px width from source to scale to 1080 width?
      // Wait, standard method is: Crop 607x1080 -> Scale to 1080x1920

      let cropX = (videoWidth - 607) / 2 // Default center
      if (faceData.found && faceData.x) {
        cropX = faceData.x - 607 / 2
        cropX = Math.max(0, Math.min(cropX, videoWidth - 607))
      }

      // Simple crop and scale
      // filterComplex = `crop=607:1080:${cropX}:0,scale=1080:1920`

      // Dynamic Zoom: We use zoompan.
      // We need to zoom into the *face center*.
      // zoompan works on the full frame, then we scale/crop?
      // Easier: Crop first, then zoom? No, resolution loss.
      // Zoompan on source, then crop?

      // Let's stick to a high-quality static crop for now to ensure stability,
      // but add a subtle "Punch In" effect using a simple scale animation if possible.
      // For reliability in this iteration, let's stick to the robust crop but ensure it's perfectly centered.

      filterComplex = `scale=1080:1920:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}:${cropX}:0[v]`
    }

    const ffmpegArgs = [
      "-ss",
      startTime.toString(),
      "-i",
      inputPath,
      "-t",
      duration.toString(),
      "-filter_complex", // Use filter_complex for flexibility
      filterComplex,
      "-map",
      "[v]", // Map the video output from filter
      "-map",
      "0:a", // Keep original audio
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "-y",
      outputPath,
    ]

    console.log("[v0] FFmpeg command:", "ffmpeg", ffmpegArgs.join(" "))

    const ffmpegProcess = spawn("ffmpeg", ffmpegArgs)
    ffmpegProcess.on("close", (code) => {
      if (code === 0) {
        console.log("[v0] ✅ Clip extracted successfully")
        resolve(outputPath)
      } else {
        console.error("[v0] ❌ FFmpeg failed with code", code)
        reject(new Error(`FFmpeg exited with code ${code}`))
      }
    })
  })
}

async function getFaceData(videoPath: string): Promise<any> {
  return new Promise((resolve) => {
    const pythonProcess = spawn("python3", ["detect_faces.py", videoPath])
    let dataString = ""

    pythonProcess.stdout.on("data", (data) => {
      dataString += data.toString()
    })

    pythonProcess.on("close", (code) => {
      try {
        const result = JSON.parse(dataString)
        console.log(`[v0] Face detection result:`, result)
        resolve(result)
      } catch (e) {
        console.error("[v0] Face detection failed:", e)
        resolve({ mode: "single", found: false })
      }
    })
  })
}

async function generateThumbnail(videoPath: string, timestamp: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ffmpegArgs = [
      "-ss",
      timestamp.toString(),
      "-i",
      videoPath,
      "-vframes",
      "1",
      "-q:v",
      "2",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-",
    ]

    const ffmpegProcess = spawn("ffmpeg", ffmpegArgs)
    const chunks: Buffer[] = []

    ffmpegProcess.stdout.on("data", (chunk) => chunks.push(chunk))
    ffmpegProcess.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks))
      else reject(new Error(`Thumbnail generation failed with code ${code}`))
    })
  })
}

async function predictViralPerformance(
  title: string,
  caption: string,
  category: string,
  duration: number,
): Promise<{ views: number; engagement: number; confidence: number }> {
  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${XAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "grok-4-fast",
      messages: [
        {
          role: "system",
          content:
            "You are a viral content analyst. Predict performance metrics based on title, caption, category, and duration.",
        },
        {
          role: "user",
          content: `Predict the viral performance for this clip:
Title: ${title}
Caption: ${caption}
Category: ${category}
Duration: ${duration}s

Return ONLY JSON:
{
  "predicted_views": 50000,
  "predicted_engagement_rate": 8.5,
  "confidence_score": 85,
  "reasoning": "Strong hook with curiosity gap"
}`,
        },
      ],
      temperature: 0.3,
      max_tokens: 500,
    }),
  })

  const result = await response.json()
  const prediction = JSON.parse(result.choices[0].message.content.match(/\{[\s\S]*\}/)?.[0] || "{}")

  return {
    views: prediction.predicted_views || 10000,
    engagement: prediction.predicted_engagement_rate || 5.0,
    confidence: prediction.confidence_score || 70,
  }
}

async function generateTitleVariations(originalTitle: string, category: string): Promise<string[]> {
  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${XAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "grok-4-fast",
      messages: [
        {
          role: "system",
          content: "You are a viral content strategist. Generate 5 different title variations for A/B testing.",
        },
        {
          role: "user",
          content: `Original title: "${originalTitle}"
Category: ${category}

Generate 5 variations optimized for different psychological triggers:
1. Curiosity Gap
2. Shock Value
3. FOMO (Fear of Missing Out)
4. Social Proof
5. Contrarian

Return ONLY JSON array: ["Title 1", "Title 2", "Title 3", "Title 4", "Title 5"]`,
        },
      ],
      temperature: 0.8,
      max_tokens: 300,
    }),
  })

  const result = await response.json()
  const variations = JSON.parse(result.choices[0].message.content.match(/\[[\s\S]*\]/)?.[0] || "[]")
  return variations.length > 0 ? variations : [originalTitle]
}

// Process video jobs
videoQueue.process(async (job) => {
  const { videoId, settings } = job.data // Get settings from job data
  console.log(`[v0] 🎬 Processing video ${videoId} with settings:`, settings)

  const tempDir = `/tmp/clippify-${videoId}`
  if (!existsSync(tempDir)) {
    await mkdir(tempDir, { recursive: true })
  }

  try {
    // Get video from database
    const { data: video, error: videoError } = await supabase.from("videos").select("*").eq("id", videoId).single()

    if (videoError || !video) {
      throw new Error(`Video not found: ${videoId}`)
    }

    // Update status to processing
    await supabase.from("videos").update({ status: "processing" }).eq("id", videoId)

    console.log(`[v0] 📥 Downloading YouTube video: ${video.source_url}`)

    const videoPath = path.join(tempDir, "input.mp4")
    const videoInfo = await ytDlp.getVideoInfo(video.source_url)

    // Get best video+audio format
    const videoFormat = videoInfo.formats?.find(
      (f: any) => f.vcodec && f.vcodec !== "none" && f.acodec && f.acodec !== "none",
    )

    if (!videoFormat?.url) {
      throw new Error("Could not extract video URL from YouTube")
    }

    // Download video file
    const videoResponse = await fetch(videoFormat.url)
    const videoBuffer = await videoResponse.arrayBuffer()
    await writeFile(videoPath, Buffer.from(videoBuffer))

    console.log("[v0] ✅ Video downloaded successfully")

    // Get audio URL for transcription
    const audioFormat = videoInfo.formats?.find((f: any) => f.acodec && f.acodec !== "none" && !f.vcodec)

    if (!audioFormat?.url) {
      throw new Error("Could not extract audio URL from YouTube video")
    }

    console.log(`[v0] 🎤 Transcribing audio with AssemblyAI`)

    // Transcribe audio
    const transcript = await assemblyClient.transcripts.transcribe({
      audio_url: audioFormat.url,
      // Request word-level timestamps for captions
      word_boost: [],
    })

    if (transcript.status === "error") {
      throw new Error(`Transcription failed: ${transcript.error}`)
    }

    console.log(`[v0] 🤖 Analyzing transcript with Grok AI`)

    const topicPrompt = settings?.topicFocus
      ? `Focus specifically on finding moments related to: "${settings.topicFocus}".`
      : "Find every possible viral, engaging moment regardless of topic."

    const pacingPrompt =
      settings?.pacing === "slow"
        ? "Select longer, more complete thoughts (45-60s)."
        : settings?.pacing === "medium"
          ? "Select balanced clips (30-45s)."
          : "Select fast-paced, punchy clips (15-30s)."

    const grokResponse = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${XAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "grok-4",
        messages: [
          {
            role: "system",
            content:
              "You are a world-class viral video editor for top creators. Your goal is to extract maximum value from content by finding every single shareable moment.",
          },
          {
            role: "user",
            content: `Analyze this transcript and identify up to 30 viral short-form video moments.
${topicPrompt}
${pacingPrompt}

For each moment, provide:
- start_time: Start time in seconds
- end_time: End time in seconds (max 60 seconds per clip)
- title: Catchy, clickbait title for the clip
- hook: The specific visual or audio hook that grabs attention
- viral_score: 0-100 score based on retention potential
- viral_reasoning: Why this specific clip will go viral (psychology)
- caption: Engaging caption text for social media (with emojis)
- hashtags: Array of 5-7 relevant, high-traffic hashtags
- category: The content category (e.g., Motivation, Humor, Finance)

Criteria for Viral Clips:
1. High Energy / Emotion
2. Relatable Situations
3. Contrarian / Shocking Statements
4. "Aha" Moments / actionable advice
5. Story loops (opening a loop and closing it)

Return ONLY valid JSON with this structure:
{
  "clips": [{
    "start_time": 45,
    "end_time": 73,
    "title": "The Secret Nobody Tells You",
    "hook": "Opens with shocking question",
    "viral_score": 94,
    "viral_reasoning": "Triggers curiosity gap immediately and delivers high-value payoff.",
    "caption": "You won't believe what happens next... 🤯💰 #mindset",
    "hashtags": ["#viral", "#trending", "#fyp", "#business", "#money"],
    "category": "Finance"
  }]
}

Transcript:
${transcript.text}

Return as many high-quality clips as possible (aim for 30).`,
          },
        ],
        temperature: 0.7,
        max_tokens: 8000, // Increased to handle larger response
      }),
    })

    if (!grokResponse.ok) {
      const errorText = await grokResponse.text()
      throw new Error(`Grok API failed: ${grokResponse.status} - ${errorText}`)
    }

    const grokResult = await grokResponse.json()
    const analysisText = grokResult.choices[0].message.content

    // Extract JSON from response (handle markdown code blocks)
    const jsonMatch = analysisText.match(/```json\n([\s\S]*?)\n```/) || analysisText.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      throw new Error("Grok did not return valid JSON")
    }

    const analysis = JSON.parse(jsonMatch[1] || jsonMatch[0])
    const moments = analysis.clips || []

    console.log(`[v0] ✅ Grok identified ${moments.length} viral moments`)

    console.log("[v0] ✂️ Cutting clips and rendering captions...")

    // DETECT FACES ONCE FOR THE WHOLE VIDEO
    console.log("[v0] 👤 Detecting faces and layout mode...")
    const faceData = await getFaceData(videoPath)
    console.log(`[v0] 🎥 Layout Mode: ${faceData.mode.toUpperCase()}`)

    const clipsToInsert = []
    const transcriptWords = (transcript.words || []) as any[]

    for (let i = 0; i < moments.length; i++) {
      const moment = moments[i]
      const rawClipPath = path.join(tempDir, `raw-clip-${i}.mp4`)
      const finalClipPath = path.join(tempDir, `clip-${i}.mp4`)

      console.log(`[v0] 📹 Processing clip ${i + 1}/${moments.length}`)

      try {
        // REMOVED: const faceCenterX = await getFaceCenter(videoPath)
        // We now pass the full faceData to extractClip

        // 1. Extract raw clip (with split screen or smart crop)
        await extractClip(videoPath, moment.start_time, moment.end_time, rawClipPath, faceData)

        // 2. Filter words for this clip
        const clipWords: CaptionWord[] = transcriptWords
          .filter((w) => w.start >= moment.start_time * 1000 && w.end <= moment.end_time * 1000)
          .map((w) => ({
            text: w.text,
            start: w.start / 1000 - moment.start_time, // Adjust to clip timeline
            end: w.end / 1000 - moment.start_time,
          }))

        // 3. Render Captions (if words exist)
        if (clipWords.length > 0) {
          console.log(`[v0] 🎨 Rendering captions for clip ${i + 1}`)
          await renderCaptions(rawClipPath, finalClipPath, clipWords, settings?.captionStyle || "hormozi")
          // Clean up raw clip
          await unlink(rawClipPath).catch(() => {})
        } else {
          console.log(`[v0] ⚠️ No words found for captioning, using raw clip`)
          // If no words, just rename raw to final
          await import("fs/promises").then((fs) => fs.rename(rawClipPath, finalClipPath))
        }

        // 4. Upload to Vercel Blob
        const fileBuffer = await readFile(finalClipPath)

        const blob = await put(`clips/${videoId}/clip-${Date.now()}-${i}.mp4`, fileBuffer, {
          access: "public",
          contentType: "video/mp4",
          token: BLOB_READ_WRITE_TOKEN,
        })

        console.log(`[v0] ✅ Uploaded clip ${i + 1}: ${blob.url}`)

        console.log(`[v0] 📸 Generating thumbnail for clip ${i + 1}`)
        const thumbnailTimestamp = moment.start_time + (moment.end_time - moment.start_time) / 2
        const thumbnailBuffer = await generateThumbnail(videoPath, thumbnailTimestamp)

        const thumbnailBlob = await put(`clips/${videoId}/thumbnail-${Date.now()}-${i}.png`, thumbnailBuffer, {
          access: "public",
          contentType: "image/png",
          token: BLOB_READ_WRITE_TOKEN,
        })

        console.log(`[v0] 🎯 Generating title variations for clip ${i + 1}`)
        const titleVariations = await generateTitleVariations(moment.title, moment.category || "General")

        console.log(`[v0] 📊 Predicting viral performance for clip ${i + 1}`)
        const prediction = await predictViralPerformance(
          moment.title,
          moment.caption || "",
          moment.category || "General",
          moment.end_time - moment.start_time,
        )

        const duration = moment.end_time - moment.start_time
        const tiktokScore = Math.min(100, Math.round(moment.viral_score * (duration < 30 ? 1.2 : 0.9)))
        const youtubeScore = Math.min(100, Math.round(moment.viral_score * (duration > 20 ? 1.1 : 0.85)))
        const instagramScore = Math.min(100, Math.round(moment.viral_score * (duration < 60 ? 1.15 : 0.88)))

        clipsToInsert.push({
          video_id: videoId,
          user_id: video.user_id,
          title: moment.title || `Clip ${i + 1}`,
          description: `${moment.viral_reasoning || moment.hook || ""}\n\nTitle Variations:\n${titleVariations.map((t, idx) => `${idx + 1}. ${t}`).join("\n")}`,
          start_time: moment.start_time,
          end_time: moment.end_time,
          duration: moment.end_time - moment.start_time,
          video_url: blob.url,
          download_url: blob.url,
          thumbnail_url: thumbnailBlob.url,
          virality_score: moment.viral_score || 75,
          predicted_views: prediction.views,
          predicted_engagement: prediction.engagement,
          tiktok_score: tiktokScore,
          youtube_score: youtubeScore,
          instagram_score: instagramScore,
          caption_style: settings?.captionStyle || "hormozi",
          alternative_titles: titleVariations,
          status: "ready",
        })

        // await supabase.from("viral_predictions").insert({
        //   clip_id: null, // Will be updated after clip insert
        //   user_id: video.user_id,
        //   predicted_score: Math.round(prediction.views / 1000), // Store in thousands
        //   accuracy_percentage: prediction.confidence,
        // })

        // Clean up clip file
        await unlink(finalClipPath).catch(() => {})
      } catch (clipError: any) {
        console.error(`[v0] ⚠️ Failed to process clip ${i + 1}:`, clipError.message)
      }
    }

    // Insert all clips into database
    if (clipsToInsert.length > 0) {
      const { error: clipsError } = await supabase.from("video_clips").insert(clipsToInsert)

      if (clipsError) {
        throw new Error(`Failed to create clips: ${clipsError.message}`)
      }
    }

    // Update video status
    await supabase
      .from("videos")
      .update({ status: "completed", clips_generated: clipsToInsert.length })
      .eq("id", videoId)

    // Clean up video file
    await unlink(videoPath).catch(() => {})

    console.log(`[v0] ✅ Successfully created ${clipsToInsert.length} clips for video ${videoId}`)

    return { success: true, clipsCreated: clipsToInsert.length }
  } catch (error: any) {
    console.error(`[v0] ❌ Error processing video ${videoId}:`, error)

    // Update video status to failed
    await supabase.from("videos").update({ status: "failed", error_message: error.message }).eq("id", videoId)

    throw error
  } finally {
    // Clean up temp directory
    await unlink(tempDir).catch(() => {})
  }
})

// API endpoint to submit jobs
app.post("/api/process-video", async (req, res) => {
  try {
    const { videoId, settings } = req.body

    if (!videoId) {
      return res.status(400).json({ error: "videoId is required" })
    }

    console.log(`[v0] Adding video ${videoId} to queue`)

    const job = await videoQueue.add({ videoId, settings })

    res.json({
      success: true,
      jobId: job.id,
      message: "Video queued for processing",
    })
  } catch (error: any) {
    console.error("[v0] Error queuing video:", error)
    res.status(500).json({ error: error.message })
  }
})

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() })
})

// Queue dashboard
app.get("/admin/queues", async (req, res) => {
  const jobCounts = await videoQueue.getJobCounts()
  const waiting = await videoQueue.getWaiting()
  const active = await videoQueue.getActive()
  const completed = await videoQueue.getCompleted()
  const failed = await videoQueue.getFailed()

  res.json({
    counts: jobCounts,
    waiting: waiting.map((j) => ({ id: j.id, data: j.data })),
    active: active.map((j) => ({ id: j.id, data: j.data })),
    completed: completed.slice(0, 10).map((j) => ({ id: j.id, data: j.data })),
    failed: failed.slice(0, 10).map((j) => ({ id: j.id, data: j.data, failedReason: j.failedReason })),
  })
})

const PORT = process.env.PORT || 3001
app.listen(PORT, () => {
  console.log(`[v0] Worker server running on port ${PORT}`)
  console.log(`[v0] Health check: http://localhost:${PORT}/health`)
  console.log(`[v0] Queue dashboard: http://localhost:${PORT}/admin/queues`)
})
