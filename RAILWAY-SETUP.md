# Railway Setup for Clippify Worker

## Upload These 4 Files to GitHub:

1. `index.ts`
2. `package.json`
3. `Dockerfile`
4. `railway.toml`

## Environment Variables to Add in Railway:

Go to Railway → Your worker service → Variables tab

Add these 5 variables (copy from Vercel → Settings → Environment Variables):

### 1. CLAUDE_API_KEY
- Copy from Vercel
- This is your Anthropic Claude API key (no OpenAI needed!)

### 2. ASSEMBLYAI_API_KEY
- Copy from Vercel

### 3. SUPABASE_URL
- Copy from Vercel

### 4. SUPABASE_SERVICE_ROLE_KEY
- Copy from Vercel (it's a long key)

### 5. NODE_ENV
- Type exactly: `production`

## After Adding Variables:

Railway will auto-restart. Check logs:
- Railway → Worker service → Deployments → Latest → Logs
- Should see: "✅ All environment variables found"
- Should see: "Worker server running on port 3001"

## Generate Domain:

1. Railway → Worker service → Settings → Networking
2. Click "Generate Domain"
3. Copy the URL (like: `clippify-worker.up.railway.app`)

## Add to Vercel:

1. Vercel → Your project → Settings → Environment Variables
2. Add new:
   - Name: `WORKER_URL`
   - Value: `https://YOUR-RAILWAY-URL` (paste the domain)
3. Redeploy your Vercel app

## Test:

Paste YouTube URL → Get Clips → Wait 2-3 minutes → See real clips!
