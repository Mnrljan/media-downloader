const express = require('express');
const cors = require('cors');
const ytdl = require('ytdl-core');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public')); // Serve frontend files

// Store for tracking downloads
const downloadProgress = new Map();

// Helper function to detect platform
function detectPlatform(url) {
    const platforms = {
        'youtube.com': 'youtube',
        'youtu.be': 'youtube',
        'instagram.com': 'instagram',
        'tiktok.com': 'tiktok',
        'twitter.com': 'twitter',
        'x.com': 'twitter',
        'facebook.com': 'facebook',
        'fb.watch': 'facebook'
    };

    for (const [domain, platform] of Object.entries(platforms)) {
        if (url.includes(domain)) {
            return platform;
        }
    }
    return null;
}

// Helper function to sanitize filename
function sanitizeFilename(filename) {
    return filename.replace(/[^\w\s.-]/g, '').replace(/\s+/g, '_').substring(0, 100);
}

// API endpoint to analyze URL and get video info
app.post('/api/analyze', async (req, res) => {
    try {
        const { url } = req.body;
        
        console.log('Analyzing URL:', url);
        
        if (!url) {
            return res.status(400).json({ error: 'URL is required' });
        }

        const platform = detectPlatform(url);
        
        if (!platform) {
            return res.status(400).json({ 
                error: 'Platform tidak didukung saat ini. Silakan gunakan YouTube URL untuk testing.' 
            });
        }

        console.log('Detected platform:', platform);
        
        let videoInfo = {};

        if (platform === 'youtube') {
            // Use yt-dlp for YouTube instead of ytdl-core (more reliable)
            console.log('Using yt-dlp for YouTube...');
            
            try {
                // Check if yt-dlp is available first
                try {
                    await execPromise('yt-dlp --version', { timeout: 5000 });
                } catch (versionError) {
                    throw new Error('YT_DLP_NOT_FOUND');
                }
                
                // Get video info using yt-dlp
                const { stdout, stderr } = await execPromise(`yt-dlp --dump-json --no-download "${url}"`, {
                    timeout: 30000
                });
                
                console.log('yt-dlp stderr:', stderr);
                
                if (!stdout.trim()) {
                    throw new Error('No data returned from yt-dlp');
                }
                
                const info = JSON.parse(stdout.trim());
                
                videoInfo = {
                    title: info.title || 'YouTube Video',
                    duration: info.duration || 0,
                    thumbnail: info.thumbnail || '',
                    author: info.uploader || info.channel || 'Unknown',
                    viewCount: info.view_count || 0,
                    formats: info.formats ? info.formats
                        .filter(f => f.vcodec && f.vcodec !== 'none' && f.ext)
                        .slice(0, 5)
                        .map(format => ({
                            quality: format.height ? `${format.height}p` : (format.quality || 'unknown'),
                            container: format.ext,
                            size: format.filesize || 'unknown'
                        })) : [{
                            quality: 'best',
                            container: 'mp4',
                            size: 'unknown'
                        }]
                };
            } catch (ytdlError) {
                console.error('YouTube yt-dlp error:', ytdlError);
                
                if (ytdlError.message === 'YT_DLP_NOT_FOUND') {
                    return res.status(500).json({ 
                        error: 'yt-dlp tidak ditemukan. Install dengan: pip install yt-dlp' 
                    });
                }
                
                return res.status(500).json({ 
                    error: 'Gagal menganalisis YouTube video. Coba URL lain atau update yt-dlp.' 
                });
            }
        } else {
            // For other platforms, use yt-dlp
            console.log('Using yt-dlp for platform:', platform);
            
            try {
                // Check if yt-dlp is available first
                try {
                    await execPromise('yt-dlp --version', { timeout: 5000 });
                } catch (versionError) {
                    throw new Error('YT_DLP_NOT_FOUND');
                }
                
                // First, try to get basic info without downloading
                const { stdout, stderr } = await execPromise(`yt-dlp --dump-json --no-download "${url}"`, {
                    timeout: 30000 // 30 second timeout
                });
                
                console.log('yt-dlp stderr:', stderr);
                
                if (!stdout.trim()) {
                    throw new Error('No data returned from yt-dlp');
                }
                
                const info = JSON.parse(stdout.trim());
                
                videoInfo = {
                    title: info.title || 'Unknown Title',
                    duration: info.duration || 0,
                    thumbnail: info.thumbnail || '',
                    author: info.uploader || info.channel || 'Unknown',
                    viewCount: info.view_count || 0,
                    formats: info.formats ? info.formats
                        .filter(f => f.vcodec && f.vcodec !== 'none' && f.ext)
                        .slice(0, 5) // Limit to 5 formats
                        .map(format => ({
                            quality: format.height ? `${format.height}p` : (format.quality || 'unknown'),
                            container: format.ext,
                            size: format.filesize || 'unknown'
                        })) : [{
                            quality: 'best',
                            container: 'mp4',
                            size: 'unknown'
                        }]
                };
            } catch (ytdlError) {
                console.error('yt-dlp error details:', ytdlError);
                
                if (ytdlError.message === 'YT_DLP_NOT_FOUND') {
                    return res.status(500).json({ 
                        error: 'yt-dlp tidak ditemukan. Silakan install dengan langkah berikut:\n1. Install Python dari python.org\n2. Jalankan: pip install yt-dlp\n3. Restart terminal dan server' 
                    });
                }
                
                if (ytdlError.cmd && ytdlError.cmd.includes('yt-dlp')) {
                    return res.status(500).json({ 
                        error: 'yt-dlp gagal menganalisis URL. Kemungkinan:\n• Link tidak valid atau private\n• Platform memblokir akses\n• Perlu update yt-dlp: pip install --upgrade yt-dlp' 
                    });
                }
                
                // If yt-dlp fails, provide basic info and let user try download anyway
                videoInfo = {
                    title: 'Media Content (Limited Info)',
                    duration: 0,
                    thumbnail: '',
                    author: 'Unknown',
                    viewCount: 0,
                    formats: [{
                        quality: 'best',
                        container: 'mp4',
                        size: 'unknown'
                    }]
                };
                
                console.log('Proceeding with limited video info due to yt-dlp error');
            }
        }

        console.log('Analysis successful:', videoInfo.title);
        
        res.json({
            platform,
            videoInfo
        });

    } catch (error) {
        console.error('Analysis error:', error);
        res.status(500).json({ 
            error: `Failed to analyze video: ${error.message}` 
        });
    }
});

// API endpoint to download video
app.post('/api/download', async (req, res) => {
    try {
        const { url, quality = 'best' } = req.body;
        
        if (!url) {
            return res.status(400).json({ error: 'URL is required' });
        }

        const platform = detectPlatform(url);
        const downloadId = Date.now().toString();
        
        // Initialize progress tracking
        downloadProgress.set(downloadId, {
            status: 'starting',
            progress: 0,
            filename: null
        });

        res.json({ downloadId, message: 'Download started' });

        // Start download process
        if (platform === 'youtube') {
            downloadYouTube(url, quality, downloadId);
        } else {
            downloadOther(url, quality, downloadId);
        }

    } catch (error) {
        console.error('Download error:', error);
        res.status(500).json({ error: 'Failed to start download' });
    }
});

// YouTube download function - now using yt-dlp
async function downloadYouTube(url, quality, downloadId) {
    // Use yt-dlp for YouTube downloads (more reliable than ytdl-core)
    console.log('Using yt-dlp for YouTube download...');
    downloadOther(url, quality, downloadId);
}

// Other platforms download function using yt-dlp
async function downloadOther(url, quality, downloadId) {
    try {
        const downloadDir = path.join(__dirname, 'downloads');
        if (!fs.existsSync(downloadDir)) {
            fs.mkdirSync(downloadDir, { recursive: true });
        }

        downloadProgress.set(downloadId, {
            status: 'downloading',
            progress: 0,
            filename: null
        });

        const qualityFlag = quality === 'best' ? 'best' : `best[height<=${quality.replace('p', '')}]`;
        const outputTemplate = path.join(downloadDir, '%(title)s.%(ext)s');
        
        const command = `yt-dlp -f "${qualityFlag}" -o "${outputTemplate}" "${url}"`;
        
        const child = exec(command);
        
        child.stdout.on('data', (data) => {
            console.log('yt-dlp output:', data.toString());
            
            // Parse progress from yt-dlp output
            const progressMatch = data.match(/(\d+\.?\d*)%/);
            if (progressMatch) {
                const progress = parseFloat(progressMatch[1]);
                downloadProgress.set(downloadId, {
                    status: 'downloading',
                    progress: Math.round(progress),
                    filename: 'Processing...'
                });
            }
        });

        child.on('close', (code) => {
            if (code === 0) {
                // Find the downloaded file
                const files = fs.readdirSync(downloadDir)
                    .filter(f => f.includes('.mp4') || f.includes('.webm'))
                    .sort((a, b) => fs.statSync(path.join(downloadDir, b)).mtime - fs.statSync(path.join(downloadDir, a)).mtime);
                
                const filename = files[0] || 'downloaded_video.mp4';
                
                downloadProgress.set(downloadId, {
                    status: 'completed',
                    progress: 100,
                    filename: filename
                });
            } else {
                downloadProgress.set(downloadId, {
                    status: 'error',
                    progress: 0,
                    filename: null,
                    error: `Download failed with code ${code}`
                });
            }
        });

        child.on('error', (error) => {
            console.error('yt-dlp error:', error);
            downloadProgress.set(downloadId, {
                status: 'error',
                progress: 0,
                filename: null,
                error: error.message
            });
        });

    } catch (error) {
        console.error('Other platform download error:', error);
        downloadProgress.set(downloadId, {
            status: 'error',
            progress: 0,
            filename: null,
            error: error.message
        });
    }
}

// API endpoint to check download progress
app.get('/api/progress/:downloadId', (req, res) => {
    const { downloadId } = req.params;
    const progress = downloadProgress.get(downloadId);
    
    if (!progress) {
        return res.status(404).json({ error: 'Download not found' });
    }
    
    res.json(progress);
});

// API endpoint to serve downloaded files
app.get('/api/download-file/:filename', (req, res) => {
    const { filename } = req.params;
    const filepath = path.join(__dirname, 'downloads', filename);
    
    if (!fs.existsSync(filepath)) {
        return res.status(404).json({ error: 'File not found' });
    }
    
    res.download(filepath, (error) => {
        if (error) {
            console.error('File download error:', error);
        } else {
            // Optionally delete file after download
            setTimeout(() => {
                try {
                    fs.unlinkSync(filepath);
                } catch (e) {
                    console.error('Error deleting file:', e);
                }
            }, 60000); // Delete after 1 minute
        }
    });
});

// Clean up old downloads periodically
setInterval(() => {
    const downloadDir = path.join(__dirname, 'downloads');
    if (fs.existsSync(downloadDir)) {
        const files = fs.readdirSync(downloadDir);
        const now = Date.now();
        const maxAge = 24 * 60 * 60 * 1000; // 24 hours
        
        files.forEach(file => {
            const filepath = path.join(downloadDir, file);
            const stats = fs.statSync(filepath);
            if (now - stats.mtime.getTime() > maxAge) {
                try {
                    fs.unlinkSync(filepath);
                    console.log(`Deleted old file: ${file}`);
                } catch (error) {
                    console.error(`Error deleting ${file}:`, error);
                }
            }
        });
    }
}, 60 * 60 * 1000); // Run every hour

// Start server
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log('Make sure you have yt-dlp installed for non-YouTube platforms');
    console.log('Install with: pip install yt-dlp');
});