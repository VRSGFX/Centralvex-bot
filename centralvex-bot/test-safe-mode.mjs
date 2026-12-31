// Tes mode aman 1 nomor (self-bot): node test-safe-mode.mjs
// Tidak butuh WhatsApp / node_modules.
import assert from 'node:assert'
import fs from 'node:fs'
import config from './config.js'
import { getDb } from './lib/db.js'

assert.equal(config.safeSelfBot, process.env.SAFE_SELF_BOT !== '0', 'safeSelfBot mengikuti env SAFE_SELF_BOT')

const db = getDb()
if (!fs.existsSync('./data/db.json')) {
  assert.equal(db.self, true, 'default self ON')
  assert.equal(db.antidelete, false, 'default antidelete OFF')
  assert.equal(db.antiedit, false, 'default antiedit OFF')
}

const handler = fs.readFileSync('./lib/handler.js', 'utf8')
assert.match(handler, /if \(config\.safeSelfBot && !isSubbot && !isOwner\) \{/, 'gate handler mode aman ada')
assert.match(handler, /if \(!isBotAccessUser\(ids\)\) return/, 'orang tanpa akses diabaikan diam-diam')
assert.match(handler, /if \(!botCmd && text\.startsWith\(config\.prefix\)\) return/, 'nomor akses cuma boleh .bot')
assert.match(handler, /if \(config\.safeSelfBot\) return\n  let db/, 'antidelete/antiedit mati di mode aman')

const agent = fs.readFileSync('./lib/bot-agent.js', 'utf8')
assert.match(agent, /export function isBotAccessUser/, 'cek whitelist .bot tersedia untuk gate handler')
assert.match(agent, /return ctx\.isOwner \|\| ctx\.ids\.some/, '.bot hanya Bos + whitelist add akses')

const group = fs.readFileSync('./lib/groupevents.js', 'utf8')
assert.match(group, /if \(config\.safeSelfBot\) return/, 'welcome/goodbye mati di mode aman')

const extras = fs.readFileSync('./lib/extras.js', 'utf8')
assert.equal((extras.match(/if \(config\.safeSelfBot\) return/g) || []).length, 2, 'fake typing mati di mode aman')

console.log('OK mode aman 1 nomor: safeSelfBot =', config.safeSelfBot)
