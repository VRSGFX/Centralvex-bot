'use strict';

// Downloader universal CentralVex — TANPA package "social-dl".
// Package itu sudah ditarik dari npm (placeholder keamanan), jadi semua
// jalur di sini memakai yt-dlp yang sudah dipasang di Dockerfile, plus
// metadata publik (iTunes Search/Lookup untuk Apple Music, oEmbed untuk
// Spotify) untuk mencocokkan lagu lalu mengambil audionya lewat pencarian
// YouTube yt-dlp. Error yang dilempar ke pemanggil selalu singkat dan
// tidak menyebut nama package internal.

const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { mkdir, mkdtemp, readFile, stat, unlink, writeFile, readdir, rm } = require('node:fs/promises');
const { fromBuffer } = require('file-type');

const MAX_GALLERY_IMAGES = 10;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const TEMP_DIR = path.join(process.cwd(), 'cache', 'temp', 'downloader');

function safeDownloadError(error) {
    const msg = String(error?.message || error || '');
    if (/^DOWNLOAD_[A-Z_]+$/.test(msg)) return new Error(msg);
    return new Error('DOWNLOAD_FAILED');
}

function isExpectedMediaType(detected, expectedType = {}, responseContentType) {
    const contentType = String(responseContentType || '').split(';')[0].trim().toLowerCase();
    const detectedMime = String(detected?.mime || '').toLowerCase();
    const isAudio = detectedMime.startsWith('audio/')
        || (detectedMime === 'video/mp4' && expectedType.audio && (detected.ext === 'm4a' || contentType === 'audio/mp4'));
    const isVideo = detectedMime.startsWith('video/')
        && !(detectedMime === 'video/mp4' && contentType.startsWith('audio/'));
    return expectedType.audio ? isAudio : isVideo;
}

async function saveToBuffer(save, expectedType) {
    await mkdir(TEMP_DIR, { recursive: true });
    const file = path.join(TEMP_DIR, `download-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.${expectedType.extension}`);
    try {
        const saveMetadata = await save(file);
        const fileInfo = await stat(file);
        if (!fileInfo.isFile() || fileInfo.size === 0) throw new Error('EMPTY_DOWNLOAD');
        const buffer = await readFile(file);
        const detected = await fromBuffer(buffer);
        if (!isExpectedMediaType(detected, expectedType, saveMetadata?.contentType)) throw new Error('MEDIA_TYPE_MISMATCH');
        return buffer;
    } catch (error) {
        if (error?.message === 'EMPTY_DOWNLOAD' || error?.message === 'MEDIA_TYPE_MISMATCH') throw error;
        throw safeDownloadError(error);
    } finally {
        await unlink(file).catch(() => {});
    }
}

async function downloadUrlToFile(url, file, referer) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error('INVALID_MEDIA_URL'); }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('INVALID_MEDIA_URL');
    const response = await fetch(parsed, {
        headers: { Accept: '*/*', 'User-Agent': 'Mozilla/5.0', ...(referer ? { Referer: referer } : {}) },
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow'
    });
    if (!response.ok) throw new Error(`MEDIA_HTTP_${response.status}`);
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_MEDIA_BYTES) throw new Error('MEDIA_TOO_LARGE');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_MEDIA_BYTES) throw new Error('INVALID_MEDIA_SIZE');
    await writeFile(file, buffer);
    return { contentType: response.headers.get('content-type') || null };
}

// ---- yt-dlp ----
function runYtDlp(args, timeout = 180_000) {
    return new Promise((resolve, reject) => {
        execFile('yt-dlp', args, { timeout, maxBuffer: 1024 * 1024 * 16 }, (err, stdout, stderr) => {
            if (err) {
                console.warn('[DOWNLOADER] yt-dlp gagal:', String(stderr || err.message).trim().split('\n').filter(Boolean).pop()?.slice(0, 200));
                return reject(new Error('DOWNLOAD_FAILED'));
            }
            resolve(String(stdout || ''));
        });
    });
}

// Unduh target (URL atau ytsearch1:...) ke buffer. audioOnly -> mp3 asli.
async function ytDlpToBuffer(target, { audioOnly = false } = {}) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cvx-dl-'));
    const outBase = path.join(dir, 'media');
    const args = [
        '--no-playlist', '--no-warnings', '--socket-timeout', '20', '--js-runtimes', 'node',
        '--max-filesize', '95M', '--retries', '2', '--fragment-retries', '2',
        '-o', `${outBase}.%(ext)s`
    ];
    if (audioOnly) args.push('-x', '--audio-format', 'mp3', '--audio-quality', '5');
    else args.push('-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b', '--merge-output-format', 'mp4');
    args.push(target);
    try {
        await runYtDlp(args);
        const files = (await readdir(dir)).filter(f => f.startsWith('media.'));
        if (!files.length) throw new Error('DOWNLOAD_FAILED');
        const file = path.join(dir, files[0]);
        const info = await stat(file);
        if (!info.size || info.size > MAX_MEDIA_BYTES) throw new Error('DOWNLOAD_FAILED');
        const buffer = await readFile(file);
        const detected = await fromBuffer(buffer);
        const extension = path.extname(files[0]).slice(1).toLowerCase() || (audioOnly ? 'mp3' : 'mp4');
        return { buffer, extension, detected };
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

async function ytDlpInfo(target) {
    try {
        const out = await runYtDlp(['--no-playlist', '--no-warnings', '--socket-timeout', '20', '--js-runtimes', 'node', '-J', target], 60_000);
        return JSON.parse(out);
    } catch { return null; }
}

function detectPlatform(url) {
    let host = '';
    try { host = new URL(String(url)).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return 'unknown'; }
    if (host === 'music.apple.com') return 'applemusic';
    if (host.endsWith('audiomack.com')) return 'audiomack';
    if (host === 'open.spotify.com') return 'spotify';
    if (host.endsWith('tiktok.com')) return 'tiktok';
    if (host.endsWith('instagram.com')) return 'instagram';
    if (host.endsWith('facebook.com') || host === 'fb.watch') return 'facebook';
    if (host.endsWith('youtube.com') || host === 'youtu.be') return 'youtube';
    return host || 'unknown';
}

// ---- galeri foto (fallback og:image bila yt-dlp tidak dapat media) ----
async function downloadImageBuffer(url, referer) {
    let parsed;
    try { parsed = new URL(String(url)); } catch { throw new Error('INVALID_IMAGE_URL'); }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('INVALID_IMAGE_URL');
    const response = await fetch(parsed, {
        headers: { Accept: 'image/*', 'User-Agent': 'Mozilla/5.0', ...(referer ? { Referer: referer } : {}) },
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow'
    });
    if (!response.ok) throw new Error(`IMAGE_HTTP_${response.status}`);
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw new Error('INVALID_IMAGE_SIZE');
    const detected = await fromBuffer(buffer);
    const mimetype = detected?.mime || response.headers.get('content-type')?.split(';')[0];
    if (!mimetype?.startsWith('image/')) throw new Error('MEDIA_TYPE_MISMATCH');
    return { buffer, mimetype, url: parsed.href };
}

function imageUrlsFromInfo(info) {
    const directImages = Array.isArray(info?.images) ? info.images : [];
    const formatImages = Array.isArray(info?.formats)
        ? info.formats.filter(item => /^(?:jpe?g|png|webp|gif|avif)$/i.test(item?.type || '')).map(item => item.url)
        : [];
    const values = [...directImages, ...formatImages].map(item => typeof item === 'string' ? item : item?.url).filter(Boolean);
    return [...new Set(values)].slice(0, MAX_GALLERY_IMAGES);
}

async function downloadPhotoGallery(info, url) {
    const urls = imageUrlsFromInfo(info);
    if (!urls.length) throw new Error('NO_IMAGES');
    const results = await Promise.all(urls.map(async imageUrl => {
        try { return await downloadImageBuffer(imageUrl, url); }
        catch (error) { console.warn('[DOWNLOADER IMAGE SKIPPED]', error.message); return null; }
    }));
    const images = results.filter(Boolean);
    if (!images.length) throw new Error('NO_DOWNLOADABLE_IMAGES');
    return {
        mediaType: 'photo',
        images,
        title: info.title || info.author || info.platform || 'Social media photos',
        author: info.author || info.artist || '',
        platform: info.platform || 'social media',
        totalImages: urls.length,
        skippedImages: urls.length - images.length,
        thumbnail: info.thumbnail || null
    };
}

async function ogImageGallery(url) {
    const res = await fetch(url, {
        headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(20_000),
        redirect: 'follow'
    });
    if (!res.ok) throw new Error('DOWNLOAD_FAILED');
    const html = await res.text();
    const images = [...html.matchAll(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi)]
        .map(m => m[1].replace(/&amp;/g, '&'));
    if (!images.length) throw new Error('DOWNLOAD_FAILED');
    const title = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] || '';
    return downloadPhotoGallery({ images, title, platform: detectPlatform(url) }, url);
}

// ---- jalur per platform ----
async function downloadYouTube(url, { audioOnly = false } = {}) {
    const { buffer, extension } = await ytDlpToBuffer(url, { audioOnly });
    return {
        buffer,
        title: undefined,
        mimetype: audioOnly ? 'audio/mpeg' : 'video/mp4',
        extension: audioOnly ? 'mp3' : extension,
        mediaType: audioOnly ? 'audio' : 'video'
    };
}

function universalOutputExtension(info, isAudio = false) {
    if (isAudio) return info?.downloadExtension || 'mp3';
    const extension = String(info?.downloadExtension || 'mp4').toLowerCase();
    return ['m3u8', 'mpd'].includes(extension) ? 'mp4' : extension;
}

async function downloadUniversal(url, { audioOnly = false } = {}) {
    const platform = detectPlatform(url);
    if (platform === 'applemusic') return downloadAppleMusic(url);
    if (platform === 'audiomack') return downloadAudiomack(url);
    if (platform === 'spotify') return downloadSpotify(url);

    const info = await ytDlpInfo(url).catch(() => null);
    try {
        const { buffer, extension, detected } = await ytDlpToBuffer(url, { audioOnly });
        const isAudio = audioOnly || String(detected?.mime || '').startsWith('audio/');
        return {
            buffer,
            title: info?.title || '',
            author: info?.uploader || info?.channel || info?.artist || '',
            platform,
            thumbnail: info?.thumbnail || null,
            isPreviewFallback: false,
            audioSource: null,
            mimetype: isAudio ? 'audio/mpeg' : 'video/mp4',
            extension: isAudio ? 'mp3' : extension,
            mediaType: isAudio ? 'audio' : 'video'
        };
    } catch (error) {
        // Postingan foto (IG/Pinterest/dll) sering tidak punya stream video:
        // coba ambil og:image-nya sebelum menyerah.
        if (!audioOnly) {
            try { return await ogImageGallery(url); } catch {}
        }
        throw safeDownloadError(error);
    }
}

async function downloadTikTok(url) {
    return downloadUniversal(url, { noWatermark: true });
}

async function downloadInstagram(url, format = 'mp4') {
    return downloadUniversal(url, { audioOnly: format === 'mp3' });
}

async function downloadFacebook(url, format = 'mp4') {
    return downloadUniversal(url, { audioOnly: format === 'mp3' });
}

// Cari audio lagu dari judul+artis lewat YouTube (yt-dlp ytsearch).
async function matchedAudio(title, artist) {
    const query = [artist, title].filter(Boolean).join(' - ').trim();
    if (!query) throw new Error('DOWNLOAD_FAILED');
    const { buffer } = await ytDlpToBuffer(`ytsearch1:${query} official audio`, { audioOnly: true });
    return buffer;
}

async function downloadSpotify(url) {
    let title = '';
    let artist = '';
    let thumbnail = null;
    try {
        const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15_000) });
        if (res.ok) {
            const j = await res.json();
            title = j.title || '';
            thumbnail = j.thumbnail_url || null;
        }
    } catch {}
    if (!/\/track\//i.test(String(url))) throw new Error('Use a Spotify track link to download one song.');
    if (!title) throw new Error('DOWNLOAD_FAILED');
    // oEmbed Spotify tidak memberi artis; judulnya cukup untuk pencarian.
    const buffer = await matchedAudio(title, artist);
    return { buffer, title, artist: artist || 'Unknown artist', thumbnail, audioSource: 'youtube', mimetype: 'audio/mpeg', extension: 'mp3', mediaType: 'audio' };
}

// Apple Music: metadata resmi dari iTunes Lookup (publik, tanpa key),
// audio lengkap dicocokkan lewat pencarian YouTube; kalau gagal, preview
// resmi Apple yang dikirim (ditandai isPreviewFallback).
async function appleTrackInfo(url) {
    let trackId = null;
    try {
        const u = new URL(String(url));
        trackId = u.searchParams.get('i') || u.pathname.match(/\/song\/[^/]+\/(\d+)/i)?.[1] || null;
    } catch {}
    if (!trackId) throw new Error('DOWNLOAD_FAILED');
    const res = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId)}&entity=song`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error('DOWNLOAD_FAILED');
    const j = await res.json();
    const t = (j.results || []).find(x => x.wrapperType === 'track' || x.kind === 'song') || j.results?.[0];
    if (!t?.trackName) throw new Error('DOWNLOAD_FAILED');
    return {
        title: t.trackName,
        artist: t.artistName || 'Unknown artist',
        album: t.collectionName || '',
        thumbnail: t.artworkUrl100 ? t.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1200x1200bb.') : null,
        previewUrl: t.previewUrl || null
    };
}

async function downloadAppleMusic(url) {
    const info = await appleTrackInfo(url);
    try {
        const buffer = await matchedAudio(info.title, info.artist);
        return {
            buffer,
            title: info.title,
            artist: info.artist,
            album: info.album,
            thumbnail: info.thumbnail,
            audioSource: 'youtube',
            isPreviewFallback: false,
            mimetype: 'audio/mpeg',
            extension: 'mp3',
            mediaType: 'audio'
        };
    } catch (error) {
        if (!info.previewUrl) throw safeDownloadError(error);
        const buffer = await saveToBuffer(
            file => downloadUrlToFile(info.previewUrl, file, 'https://music.apple.com/'),
            { extension: 'm4a', audio: true }
        );
        return {
            buffer,
            title: info.title,
            artist: info.artist,
            album: info.album,
            thumbnail: info.thumbnail,
            audioSource: 'apple-preview',
            isPreviewFallback: true,
            mimetype: 'audio/mp4',
            extension: 'm4a',
            mediaType: 'audio'
        };
    }
}

const MAX_AUDIOMACK_ALBUM_TRACKS = 30;

function isAudiomackAlbumUrl(url) {
    try { return /\/(?:album|playlist)\//i.test(new URL(String(url)).pathname); } catch { return false; }
}

function extractAudiomackTrackUrls(html, albumUrl) {
    const urls = [];
    let albumSlug = '';
    try { albumSlug = new URL(String(albumUrl)).pathname.split('/').filter(Boolean).pop()?.toLowerCase() || ''; } catch {}
    const add = value => {
        try {
            const parsed = new URL(String(value).replace(/\\u0026/g, '&').replace(/\\\//g, '/'), albumUrl);
            if (!/^https?:$/.test(parsed.protocol) || !/audiomack\.com$/i.test(parsed.hostname.replace(/^www\./i, ''))) return;
            if (!/\/song\//i.test(parsed.pathname)) return;
            if (albumSlug && parsed.pathname.split('/').filter(Boolean).pop()?.toLowerCase() === albumSlug) return;
            parsed.hash = '';
            const normalized = parsed.href;
            if (!urls.includes(normalized)) urls.push(normalized);
        } catch {}
    };
    for (const match of String(html || '').matchAll(/https?:\/\/(?:www\.)?audiomack\.com\/[^"'\\\s]+\/song\/[^"'\\\s]+|\/[^"'\\\s]+\/song\/[^"'\\\s]+/gi)) add(match[0]);
    return urls.slice(0, MAX_AUDIOMACK_ALBUM_TRACKS);
}

async function downloadAudiomackTrack(url) {
    const info = await ytDlpInfo(url).catch(() => null);
    const { buffer } = await ytDlpToBuffer(url, { audioOnly: true });
    return {
        buffer,
        title: info?.title || 'Audiomack track',
        artist: info?.uploader || info?.artist || 'Unknown artist',
        album: info?.album || '',
        thumbnail: info?.thumbnail || null,
        mimetype: 'audio/mpeg',
        extension: 'mp3',
        mediaType: 'audio'
    };
}

async function downloadAudiomack(url) {
    if (!isAudiomackAlbumUrl(url)) return downloadAudiomackTrack(url);
    const response = await fetch(url, { headers: { Accept: 'text/html,application/xhtml+xml', Referer: 'https://audiomack.com/' }, signal: AbortSignal.timeout(30_000), redirect: 'follow' });
    if (!response.ok) throw new Error('DOWNLOAD_FAILED');
    const trackUrls = extractAudiomackTrackUrls(await response.text(), url);
    if (!trackUrls.length) throw new Error('AUDIOMACK_ALBUM_TRACKS_NOT_FOUND');
    const tracks = [];
    const failures = [];
    for (const trackUrl of trackUrls) {
        try { tracks.push(await downloadAudiomackTrack(trackUrl)); }
        catch (error) { failures.push({ url: trackUrl, error }); }
    }
    if (!tracks.length) throw new Error('AUDIOMACK_ALBUM_NO_DOWNLOADABLE_TRACKS');
    return { mediaType: 'audio-album', title: 'Audiomack album', albumUrl: url, tracks, totalTracks: trackUrls.length, failedTracks: failures.length };
}

async function sendDownloadedMedia(sock, m, media, caption = '⬇️ *Social Downloader*') {
    if (media?.mediaType === 'photo' && Array.isArray(media.images)) {
        if (media.images.length > 1 && typeof sock.sendAlbumMessage === 'function' && media.images.every(image => image.url)) {
            try {
                const items = media.images.map(image => ({
                    type: 'image',
                    image: { url: image.url, sourceUrl: image.url, imageHighResUrl: image.url, mimetype: image.mimetype }
                }));
                const sentAlbum = await sock.sendAlbumMessage(m.chat, items, {
                    quoted: m,
                    text: `${caption}${media.title ? `\n${media.title}` : ''}`,
                    footer: `Photo carousel · ${media.images.length} images`
                });
                if (sentAlbum?.key?.id || sentAlbum?.message?.key?.id || sentAlbum?.id) {
                    return { sent: media.images.length, total: media.images.length, failed: 0, album: true };
                }
            } catch (error) {
                console.warn('[DOWNLOADER ALBUM FALLBACK]', error.message);
            }
        }
        const sent = [];
        const failures = [];
        for (const [index, image] of media.images.entries()) {
            const imageCaption = index === 0
                ? `${caption}${media.title ? `\n${media.title}` : ''}\n🖼️ ${index + 1}/${media.images.length}`
                : `🖼️ ${index + 1}/${media.images.length}`;
            try {
                await sock.sendMessage(m.chat, { image: image.buffer, mimetype: image.mimetype, caption: imageCaption }, { quoted: index === 0 ? m : undefined });
                sent.push(index);
            } catch (error) {
                failures.push({ index, error });
                console.warn('[DOWNLOADER IMAGE SEND SKIPPED]', index + 1, error.message);
            }
        }
        if (!sent.length) throw new Error('WHATSAPP_COULD_NOT_SEND_IMAGES');
        return { sent: sent.length, total: media.images.length, failed: failures.length, album: false };
    }

    if (media?.mediaType === 'audio' || /^audio\//i.test(media?.mimetype || '')) {
        await sock.sendMessage(m.chat, { audio: media.buffer, mimetype: media.mimetype || 'audio/mpeg', fileName: media.fileName || `download.${media.extension || 'mp3'}`, ptt: false, caption }, { quoted: m });
        return { sent: 1, total: 1, failed: 0 };
    }
    if (/^image\//i.test(media?.mimetype || '')) {
        await sock.sendMessage(m.chat, { image: media.buffer, mimetype: media.mimetype, caption }, { quoted: m });
        return { sent: 1, total: 1, failed: 0 };
    }
    await sock.sendMessage(m.chat, { video: media.buffer, mimetype: media.mimetype || 'video/mp4', caption }, { quoted: m });
    return { sent: 1, total: 1, failed: 0 };
}

module.exports = {
    detectPlatform,
    downloadYouTube,
    downloadUniversal,
    downloadTikTok,
    downloadInstagram,
    downloadFacebook,
    downloadSpotify,
    downloadAppleMusic,
    downloadAudiomack,
    extractAudiomackTrackUrls,
    downloadImageBuffer,
    sendDownloadedMedia,
    saveToBuffer,
    safeDownloadError,
    isExpectedMediaType,
    universalOutputExtension
};
