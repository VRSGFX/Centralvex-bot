// .crm / .sc — inspect pesan yang di-reply (KHUSUS OWNER).
// Yang diambil adalah struktur/raw pesan yang terlihat di chat ini,
// BUKAN source code server bot orang lain (itu tidak pernah terkirim ke chat).
import crypto from 'crypto'

export const CRM_HELP = (prefix = '.') =>
  `🕵️ *CRM / SC — INSPECT PESAN (OWNER)*\n` +
  `Reply pesan apa pun (termasuk pesan bot lain), lalu ketik:\n` +
  `• *${prefix}crm* — ringkasan + file raw pesan (.js)\n` +
  `• *${prefix}crm -raw* — raw JSON pesan ter-quote\n` +
  `• *${prefix}crm relay* — kirim ulang pesan ter-quote, ID baru\n` +
  `• *${prefix}sc* — file raw/struktur pesan bot yang di-reply\n\n` +
  `Catatan jujur: yang bisa diambil cuma struktur/raw pesan yang terlihat di chat, bukan source code server bot orang lain.`

const WRAPPERS = ['viewOnceMessageV2', 'viewOnceMessage', 'viewOnceMessageV2Extension', 'ephemeralMessage', 'documentWithCaptionMessage']

// cari contextInfo berisi quotedMessage di pesan command (extendedText, image caption, dll)
export function findQuotedContext(message) {
  const seen = new Set()
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 6 || seen.has(node)) return null
    seen.add(node)
    if (node.contextInfo?.quotedMessage) return node.contextInfo
    for (const v of Object.values(node)) {
      const hit = walk(v, depth + 1)
      if (hit) return hit
    }
    return null
  }
  return walk(message, 0)
}

export function messageTypeOf(message) {
  if (!message || typeof message !== 'object') return 'unknown'
  return Object.keys(message).find(k => k !== 'messageContextInfo') || 'unknown'
}

export function innerTypeOf(message) {
  let x = message
  for (let i = 0; i < 4; i++) {
    const t = messageTypeOf(x)
    if (!WRAPPERS.includes(t) || !x[t]?.message) return t
    x = x[t].message
  }
  return messageTypeOf(x)
}

// objek raw pesan ter-quote persis seperti yang diterima bot dari chat
export function buildQuotedRaw(m) {
  const ctx = findQuotedContext(m?.message)
  if (!ctx?.quotedMessage) return null
  const chat = m.key?.remoteJid || m.chat || ''
  const sender = ctx.participant || ctx.remoteJid || chat
  return {
    key: {
      remoteJid: chat,
      fromMe: false,
      id: ctx.stanzaId || '',
      ...(String(chat).endsWith('@g.us') ? { participant: sender } : {})
    },
    message: ctx.quotedMessage,
    ...(ctx.quotedMessage?.messageContextInfo ? {} : {}),
    _crm: {
      source: 'crmstore',
      chat,
      sender,
      stanzaId: ctx.stanzaId || '',
      participant: ctx.participant || '',
      mentionedJid: ctx.mentionedJid || [],
      forwardingScore: ctx.forwardingScore ?? null,
      isForwarded: !!ctx.isForwarded
    }
  }
}

function nodeInfo(raw) {
  // info node mentah hanya ada kalau library menyertakannya di objek pesan
  const node = raw?.message?.node || raw?.node || null
  if (!node || typeof node !== 'object') return null
  return {
    tag: node.tag || 'message',
    attrs: node.attrs ? Object.keys(node.attrs).length : 0,
    children: Array.isArray(node.content) ? node.content.length : (node.children?.length ?? 0)
  }
}

export function summarizeQuoted(raw) {
  const type = messageTypeOf(raw?.message)
  const inner = innerTypeOf(raw?.message)
  const node = nodeInfo(raw)
  const lines = [
    `• Type     : ${type}${inner !== type ? ` (${inner})` : ''}`,
    `• Source   : ${raw?._crm?.source || 'crmstore'}`,
    `• Chat     : ${raw?._crm?.chat || raw?.key?.remoteJid || '-'}`,
    `• Node Chat: ${raw?._crm?.chat || raw?.key?.remoteJid || '-'}`,
    `• ID       : ${raw?.key?.id || '-'}`,
    `• Node ID  : ${raw?.key?.id || '-'}`,
    `• Sender   : ${String(raw?._crm?.sender || '-').split('@')[0].split(':')[0] || '-'}`,
    `• Node Tag : ${node?.tag || 'message'}`,
    `• Attrs    : ${node ? node.attrs : 1}`,
    `• Children : ${node ? node.children : 0}`
  ]
  return lines.join('\n')
}

// JSON aman: Buffer/Uint8Array -> base64 ringkas, BigInt/Long -> string, circular dipotong
export function safeStringify(value, space = 2) {
  const seen = new WeakSet()
  return JSON.stringify(value, (key, v) => {
    if (typeof v === 'bigint') return v.toString()
    if (v && typeof v === 'object') {
      if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
        const buf = Buffer.from(v)
        return { type: 'Buffer', length: buf.length, base64: buf.toString('base64') }
      }
      if (v.type === 'Buffer' && Array.isArray(v.data)) {
        const buf = Buffer.from(v.data)
        return { type: 'Buffer', length: buf.length, base64: buf.toString('base64') }
      }
      if (typeof v.toNumber === 'function' && 'low' in v && 'high' in v) return String(v)
      if (seen.has(v)) return '[Circular]'
      seen.add(v)
    }
    return v
  }, space)
}

export function rawFileFor(raw) {
  const type = messageTypeOf(raw?.message).replace(/[^a-zA-Z0-9_-]/g, '') || 'message'
  const json = safeStringify(raw)
  return {
    fileName: `${type}.js`,
    content: `// Raw message hasil ${'CENTRALVEX'} .crm — struktur pesan yang terlihat di chat,\n// bukan source code server bot lain.\nconst message = ${json};\n\nmodule.exports = message;\n`
  }
}

export function newRelayId() {
  return '3EB0' + crypto.randomBytes(14).toString('hex').toUpperCase()
}

export async function relayQuoted(sock, chat, raw) {
  if (typeof sock?.relayMessage !== 'function') throw new Error('relayMessage tidak tersedia di library bot ini')
  const messageId = newRelayId()
  await sock.relayMessage(chat, raw.message, { messageId })
  return messageId
}

export async function runCrmCommand({ sock, m, args = [], isOwner = false, reply, prefix = '.', mode = 'crm' }) {
  if (!isOwner) {
    await reply('❌ Khusus owner.')
    return true
  }
  const raw = buildQuotedRaw(m)
  const arg = String(args[0] || '').toLowerCase()
  if (!raw) {
    await reply(`❌ Reply dulu pesan yang mau di-inspect, Bos.\n\n${CRM_HELP(prefix)}`)
    return true
  }
  const summary = summarizeQuoted(raw)

  if (mode === 'crm' && arg === 'relay') {
    try {
      const id = await relayQuoted(sock, m.chat, raw)
      await reply(`✅ Relayed. New ID:\n${id}`)
    } catch (e) {
      await reply('❌ Relay gagal: ' + String(e?.message || e).split('\n')[0].slice(0, 160))
    }
    return true
  }

  if (mode === 'crm' && (arg === '-raw' || arg === 'raw')) {
    const json = safeStringify(raw)
    if (json.length <= 3500) {
      await reply('```json\n' + json + '\n```')
    } else {
      const type = messageTypeOf(raw.message).replace(/[^a-zA-Z0-9_-]/g, '') || 'message'
      await sock.sendMessage(m.chat, {
        document: Buffer.from(json, 'utf8'),
        mimetype: 'application/json',
        fileName: `${type}.json`,
        caption: summary
      }, { quoted: m })
    }
    return true
  }

  // .crm biasa dan .sc: file raw + ringkasan
  const { fileName, content } = rawFileFor(raw)
  const caption = (mode === 'sc'
    ? `📄 *SC — STRUKTUR PESAN BOT*\n${summary}\n\nCatatan: ini struktur/raw pesan yang terlihat di chat, bukan source code server bot lain.`
    : summary)
  await sock.sendMessage(m.chat, {
    document: Buffer.from(content, 'utf8'),
    mimetype: 'text/javascript',
    fileName,
    caption
  }, { quoted: m })
  return true
}
