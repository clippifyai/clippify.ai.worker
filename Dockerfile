# Use Node.js LTS
FROM node:20-slim

# Install FFmpeg, Python, and system dependencies
RUN apt-get update && apt-get install -y \
    ffmpeg \
    python3 \
    python3-pip \
    python3-opencv \
    fonts-liberation \
    fontconfig \
    curl \
    unzip \
    && rm -rf /var/lib/apt/lists/*

RUN pip3 install opencv-python-headless numpy --break-system-packages

# Download and install Google Fonts
RUN mkdir -p /usr/share/fonts/googlefonts && \
    curl -L "https://github.com/google/fonts/raw/main/ofl/anton/Anton-Regular.ttf" -o /usr/share/fonts/googlefonts/Anton-Regular.ttf && \
    curl -L "https://github.com/google/fonts/raw/main/ofl/bangers/Bangers-Regular.ttf" -o /usr/share/fonts/googlefonts/Bangers-Regular.ttf && \
    curl -L "https://github.com/google/fonts/raw/main/ofl/montserrat/Montserrat-Bold.ttf" -o /usr/share/fonts/googlefonts/Montserrat-Bold.ttf && \
    curl -L "https://github.com/google/fonts/raw/main/ofl/roboto/Roboto-Bold.ttf" -o /usr/share/fonts/googlefonts/Roboto-Bold.ttf && \
    curl -L "https://github.com/google/fonts/raw/main/ofl/lato/Lato-Regular.ttf" -o /usr/share/fonts/googlefonts/Lato-Regular.ttf && \
    fc-cache -f -v

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install Node dependencies
RUN npm install

# Copy source code
COPY . .

# Build TypeScript
RUN npm run build

# Start the worker
CMD ["npm", "start"]
