// Tes lokal .bot tanpa WhatsApp & tanpa AI online:
//   BOT_AI_FREE=off node test-bot-agent.mjs
import fs from 'fs'
import assert from 'assert'

process.env.BOT_AI_FREE = process.env.BOT_AI_FREE || 'off'
const { handleBotCommand, routeBotPending, detectIntent, parseDurationMs, parseResetAt, normalizeNumber } =
  await import('./lib/bot-agent.js')

const sent = []
const sock = {
  sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'x' } } },
  relayMessage: async () => { throw new Error('mock: no baileys') }
}
const mkCtx = (argText, { ids = ['6285726893424'], isOwner = true } = {}) => ({
  sock,
  m: { chat: '6285726893424@s.whatsapp.net', key: { remoteJid: '6285726893424@s.whatsapp.net', id: '1' } },
  argText, ids, isOwner, pushName: 'Bos',
  reply: (t) => sock.sendMessage('6285726893424@s.whatsapp.net', { text: t }),
  react: async () => {},
  mentioned: [], quotedSender: null
})
const lastText = () => [...sent].reverse().find((s) => s.content.text)?.content.text || ''

// unit kecil
assert.equal(normalizeNumber('0857-2689-3424'), '6285726893424')
assert.equal(parseDurationMs('2 jam 30 menit'), 2.5 * 3600e3)
assert.ok(parseResetAt(new Headers({ 'retry-after': '3600' })) > Date.now() + 3500e3)
assert.equal(detectIntent('buat web toko sepatu'), 'web')
assert.equal(detectIntent('buat video kota neon three js'), 'video')
assert.equal(detectIntent('buat apk kasir'), 'apk')
assert.equal(detectIntent('add akses 62812'), 'akses')
assert.equal(detectIntent('jelaskan gravitasi'), 'chat')

// orang tanpa akses ditolak
await handleBotCommand(mkCtx('woiii', { ids: ['6281111111111'], isOwner: false }))
assert.match(lastText(), /khusus Bos CentralVex/)

// Bos kasih akses, lalu orang itu bisa pakai
await handleBotCommand(mkCtx('add akses 6281111111111'))
assert.match(lastText(), /bisa pakai/)
await handleBotCommand(mkCtx('woiii', { ids: ['6281111111111'], isOwner: false }))
assert.match(lastText(), /Woiii kak/)

// sapa Bos + status
await handleBotCommand(mkCtx('woiii'))
assert.match(lastText(), /BOS CENTRALVEX/)
await handleBotCommand(mkCtx('status'))
assert.match(lastText(), /STATUS CENTRALVEX BOT/)

// tambah button lokal (tanpa AI)
await handleBotCommand(mkCtx('tambah button Promo .promo'))
assert.match(lastText(), /Button \*Promo\*.*ditambah/)

// buat web saat AI off -> template lokal tetap terkirim (dokumen/preview) + label offline
sent.length = 0
await handleBotCommand(mkCtx('buat web toko sepatu namanya tokoku'))
assert.ok(sent.some((s) => s.content.document), 'web harus terkirim sebagai dokumen saat preview mock gagal')
assert.match(lastText(), /template lokal|jadi, Bos/)

// buat APK -> ditanya pilihan, jawab polos "4" -> ZIP project terkirim
await handleBotCommand(mkCtx('buat apk kasir sederhana'))
assert.match(lastText(), /Flutter/)
sent.length = 0
const handled = await routeBotPending({
  sock, text: '4', ids: ['6285726893424'], isOwner: true, pushName: 'Bos',
  m: { chat: '6285726893424@s.whatsapp.net', key: { remoteJid: '6285726893424@s.whatsapp.net', id: '2' } },
  reply: (t) => sock.sendMessage('6285726893424@s.whatsapp.net', { text: t }),
  react: async () => {}
})
assert.equal(handled, true)
const zipMsg = sent.find((s) => s.content.mimetype === 'application/zip')
assert.ok(zipMsg && zipMsg.content.document.length > 1000, 'ZIP APK harus terkirim')
assert.match(lastText(), /Project APK/)

// mode OFF manual -> ditanya apa pun dijawab kapan reset
await handleBotCommand(mkCtx('off 2 jam'))
assert.match(lastText(), /OFF selama/)
await handleBotCommand(mkCtx('woiii'))
assert.match(lastText(), /lagi OFF/)
assert.match(lastText(), /Tunggu sekitar/)
await handleBotCommand(mkCtx('on'))
assert.match(lastText(), /ONLINE lagi/)

// bersihkan state tes
fs.rmSync('./data/bot-agent.json', { force: true })
console.log('✅ Semua tes .bot lulus')
