# Deploy Clippify Worker to Railway

## What You Need to Upload to GitHub:

Upload ONLY these 3 files to your GitHub repository:
1. **index.ts** (the main worker code)
2. **package.json** (dependencies)
3. **Dockerfile** (build instructions)

DO NOT upload the `src` folder or `tsconfig.json` - they are not needed.

## Step-by-Step:

### 1. Delete Old Files from GitHub
1. Go to your clippify-worker repository on GitHub
2. Delete ALL files (click on each file → click trash icon → commit)

### 2. Upload New Files
1. Click "Add file" → "Upload files"
2. Drag these 3 files from your worker folder:
   - index.ts
   - package.json  
   - Dockerfile
3. Click "Commit changes"

### 3. Redeploy on Railway
1. Go to Railway dashboard
2. Your project will auto-deploy with the new files
3. Wait 2-3 minutes

### 4. Check if it works
1. Go to your Railway worker URL in browser
2. Add `/health` to the end
3. You should see: `{"status":"ok","timestamp":"..."}`

That's it! The worker is now running.
