// .hd : memperjelas DAN menghaluskan foto. Pipeline (murni ffmpeg di server sendiri, tanpa API luar):
//   1. deblock + deringing  -> hilangkan kotak-kotak & noda tepi bekas kompresi JPEG/WhatsApp
//   2. denoise              -> nlmeans (foto kecil/sedang) atau hqdn3d (foto besar, lebih cepat)
//   3. perbesar Lanczos     -> foto kecil dua tahap, tiap tahap dihaluskan bilateral (tepi tetap terjaga)
//   4. bilateral akhir      -> permukaan jadi mulus, garis tepi tidak ikut kabur, tangga/jagged hilang
//   5. CAS tipis + saturasi sedikit -> kembalikan kesan tajam tanpa efek "gosong"
// Ini peningkatan klasik (bukan AI): detail yang memang tidak ada di foto asli tidak bisa "dikarang",
// tapi hasilnya jauh lebih bersih & mulus dibanding sekadar dipertajam.

import fs from 'fs'
import { exec } from 'child_process'
import { promisify } from 'util'
import { tmp, clean, run } from './media.js'

const execp = promisify(exec)
const short = (e) => String(e?.message || e).split('\n')[0].slice(0, 120)

async function dimensions(file) {
  const { stdout } = await execp(`ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "${file}"`)
  const [w, h] = stdout.trim().split('x').map(Number)
  if (!w || !h) throw new Error('gambar tidak terbaca')
  return { w, h }
}

// faktor perbesaran: foto kecil dibesarkan sampai sisi terpanjang ±2048px (maks 4x), foto besar tidak diperbesar lagi
export function planScale({ w, h }) {
  const longest = Math.max(w, h)
  const factor = Math.min(4, Math.max(1, 2048 / longest))
  const even = (n) => Math.max(2, Math.round(n / 2) * 2)
  return { factor, W: even(w * factor), H: even(h * factor) }
}

// Rangkaian filter ffmpeg. mode 'full' = kualitas terbaik; 'basic' = cadangan kalau build ffmpeg
// tidak punya filter pp / nlmeans / bilateral / cas.
export function buildHdFilter(dim, mode = 'full') {
  const { factor, W, H } = planScale(dim)
  const up = factor > 1.01
  const scale = `scale=${W}:${H}:flags=lanczos`
  if (mode === 'basic') {
    return [
      'hqdn3d=3:3:6:6',
      ...(up ? [scale] : []),
      'smartblur=1.0:0.8:12',           // haluskan area datar saja, tepi tidak ikut kabur
      'unsharp=3:3:0.45:3:3:0.0',
      'eq=saturation=1.04'
    ].join(',')
  }
  const denoise = dim.w * dim.h <= 3_200_000 ? 'nlmeans=s=3.5:p=5:r=9' : 'hqdn3d=3:3:6:6'
  const parts = ['pp=hb|a/vb|a/dr|a', denoise]
  if (factor >= 1.6) parts.push('scale=iw*2:ih*2:flags=lanczos', 'bilateral=sigmaS=1.2:sigmaR=0.08:planes=7')
  if (up) parts.push(scale)
  parts.push('bilateral=sigmaS=1.2:sigmaR=0.07:planes=7', 'cas=strength=0.3', 'eq=saturation=1.04')
  return parts.join(',')
}

// HD beneran pakai AI (api-faa superhd): upload foto ke host sementara, minta
// versi super HD, validasi hasilnya gambar asli & tidak lebih kecil dari asal.
// Kalau API/host lagi down, lempar error -> pemanggil fallback ke ffmpeg lokal.
async function enhanceAi(buf) {
  const form = new FormData()
  form.append('files[]', new Blob([buf], { type: 'image/jpeg' }), 'hd.jpg')
  let url = null
  for (const host of ['https://uguu.se/upload.php', 'https://qu.ax/upload.php']) {
    try {
      const r = await fetch(host, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) })
      const j = await r.json().catch(() => null)
      url = j?.files?.[0]?.url || null
      if (url) break
    } catch {}
  }
  if (!url) throw new Error('upload foto gagal')
  const res = await fetch(`https://api-faa.my.id/faa/superhd?url=${encodeURIComponent(url)}`, {
    signal: AbortSignal.timeout(90000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K)', Accept: 'image/*' }
  })
  if (!res.ok) throw new Error(`superhd HTTP ${res.status}`)
  const out = Buffer.from(await res.arrayBuffer())
  if (out.length < 10240) throw new Error('hasil superhd kosong/kecil')
  const input = tmp('jpg'); const outFile = tmp('jpg')
  fs.writeFileSync(input, buf); fs.writeFileSync(outFile, out)
  try {
    const from = await dimensions(input)
    const to = await dimensions(outFile)
    if (Math.max(to.w, to.h) < Math.max(from.w, from.h)) throw new Error('hasil superhd lebih kecil dari asal')
    return { buffer: out, from, to, ai: true }
  } finally { clean(input, outFile) }
}

export async function enhanceImage(buf) {
  try {
    return await enhanceAi(buf)
  } catch (e) {
    console.log('[cvx] hd AI gagal, fallback ffmpeg:', short(e))
  }
  const input = tmp('jpg')
  const out = tmp('jpg')
  fs.writeFileSync(input, buf)
  try {
    const dim = await dimensions(input)
    const { W, H } = planScale(dim)
    let lastErr
    for (const mode of ['full', 'basic']) {
      try {
        await run(`timeout 120 ffmpeg -y -i "${input}" -vf "${buildHdFilter(dim, mode)}" -frames:v 1 -q:v 2 "${out}"`)
        return { buffer: fs.readFileSync(out), from: dim, to: { w: W, h: H } }
      } catch (e) { lastErr = e; console.log(`[cvx] hd mode ${mode} gagal:`, short(e)) }
    }
    throw lastErr
  } finally { clean(input, out) }
}

// ctx: { sock, m, args, reply, react, getQuoted, unwrap, dl, prefix }
export async function runHd({ sock, m, args, reply, react, getQuoted, unwrap, dl, prefix }) {
  const own = unwrap(m.message)
  const q = getQuoted(m)
  const target = own?.imageMessage ? { key: m.key, message: own } : (q?.message?.imageMessage ? q : null)
  if (!target) return reply(`Reply sebuah foto dengan ${prefix}hd\n(atau kirim foto dengan caption ${prefix}hd)\n\nHasil dikirim sebagai dokumen biar HD-nya tidak dikompres WhatsApp. ${prefix}hd foto → kirim sebagai foto biasa.`)
  await react('⏳')
  try {
    const { buffer, from, to, ai } = await enhanceImage(await dl(sock, target))
    const caption = `✨ HD ${ai ? 'AI Super HD' : 'halus'}  ${from.w}×${from.h} → ${to.w}×${to.h}\nFile dokumen biar WhatsApp tidak mengompres kualitasnya.`
    if ((args[0] || '').toLowerCase() === 'foto') {
      await sock.sendMessage(m.chat, { image: buffer, caption }, { quoted: m })
    } else {
      await sock.sendMessage(m.chat, { document: buffer, mimetype: 'image/jpeg', fileName: 'centralvex-hd.jpg', caption }, { quoted: m })
    }
    await react('✅')
  } catch (e) {
    console.log('[cvx] hd gagal:', short(e))
    await react('❌')
    await reply('❌ Gagal memperjelas foto: ' + short(e))
  }
}
