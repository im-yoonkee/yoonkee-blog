/**
 * 音源子源实现集 —— Workers 兼容（纯 fetch，零 Node 依赖，无顶层副作用）
 *
 * 【对接契约 —— 集成方必读】
 * 本文件导出若干 provider 对象/工厂，每个 provider 实现以下方法的子集：
 *
 *   getUrl(info, quality) → 返回音频直链字符串；失败一律 throw（不要返回空/error 对象）
 *   search(keyword)       → 返回歌曲数组 [{ id, name, singer, albumName, interval, pic, source, qualitys? }]；无结果 throw
 *   getPic(info)          → 返回封面图 URL 字符串；失败 throw
 *
 *   info    = { id, name, singer, albumName, interval, source }（从搜索结果项原样透传）
 *   quality = '128k' | '320k' | 'flac' | 'flac24bit'
 *
 * 框架层职责（本文件不负责）：链式调度、超时隔离、Promise.allSettled 聚合搜索、去重。
 * 本文件每个 provider 都是纯单源逻辑，throw 即表示"该源不行，请 fallback 下一个"。
 *
 * 集成方式见文件末尾注册示例。各子源实测存活状态也在末尾，注册前必读——
 * 已死的源注册了只是白白消耗 fallback 时间和 Workers subrequest 配额。
 */

// ========== API 端点 ==========
const XINGHAI_API = 'https://music-api.gdstudio.xyz/api.php?use_xbridge3=true&loader_name=forest&need_sec_link=1&sec_link_scene=im&theme=light'
const SUYIN_QQ_API = 'https://oiapi.net/api/QQ_Music'
const SUYIN_QQ_KEY = 'oiapi-ef6133b7-ac2f-dc7d-878c-d3e207a82575'
const SUYIN_163_API = 'https://oiapi.net/api/Music_163'
const SUYIN_KW_API = 'https://oiapi.net/api/Kuwo'
const SUYIN_MG_API = 'https://api.xcvts.cn/api/music/migu'
const QISHUI_SEARCH_API = 'https://api-vehicle.volcengine.com/v2/search/type'
const QISHUI_H5_API = 'https://api.qishui.com/luna/h5/track'

const CHANGQING = {
  tx: 'http://175.27.166.236/kgqq/qq.php?type=mp3&id={id}&level={level}',
  wy: 'http://175.27.166.236/wy/wy.php?type=mp3&id={id}&level={level}',
  kw: 'https://musicapi.haitangw.net/music/kw.php?type=mp3&id={id}&level={level}',
  kg: 'https://music.haitangw.cc/kgqq/kg.php?type=mp3&id={id}&level={level}',
  mg: 'https://music.haitangw.cc/musicapi/mg.php?type=mp3&id={id}&level={level}',
}
const NIANXIN = {
  tx: 'https://music.nxinxz.com/kgqq/tx.php?id={id}&level={level}&type=mp3',
  wy: 'http://music.nxinxz.com/wy.php?id={id}&level={level}&type=mp3',
  kw: 'http://music.nxinxz.com/kw.php?id={id}&level={level}&type=mp3',
  kg: 'https://music.nxinxz.com/kgqq/kg.php?id={id}&level={level}&type=mp3',
  mg: 'http://music.nxinxz.com/mg.php?id={id}&level={level}&type=mp3',
}

// ========== 音质映射 ==========
const CHKSZ_LEVEL = { '128k': 'standard', '320k': 'exhigh', 'flac': 'lossless', 'flac24bit': 'jymaster' }
const XINGHAI_BR = { '128k': '128', '192k': '192', '320k': '320', 'flac': '740', 'flac24bit': '999' }
const XINGHAI_SRC = { wy: 'netease', tx: 'tencent', kw: 'kuwo', kg: 'kugou', mg: 'migu' }
const SUYIN_QQ_BR = { '128k': 7, '320k': 5, 'flac': 4, 'hires': 3, 'flac24bit': 1, 'master': 1 }
const SUYIN_KW_BR = { 'flac': 1, '320k': 5, '128k': 7 }

// ========== 工具函数 ==========
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

async function httpGet(url, { timeout = 10000, headers = {} } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
      redirect: 'follow',
    })
    const text = await resp.text()
    try { return JSON.parse(text) } catch { return text }
  } finally {
    clearTimeout(timer)
  }
}

function validateUrl(url) {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) return url
  throw new Error('无效URL')
}

function extractUrlFromMsg(msg) {
  if (!msg || typeof msg !== 'string') return null
  const m = msg.match(/https?:\/\/[^\s"'<>]+/)
  return m ? m[0] : null
}

function cleanText(text) {
  if (!text) return ''
  return String(text).replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '').replace(/[【】《》"""'''·,，。!！?？:：;；/\\|\-]/g, '').trim().toLowerCase()
}

function checkSongMatch(apiName, apiArtist, musicInfo) {
  const a = cleanText(apiName), b = cleanText(musicInfo.name || '')
  if (!a || !b || (!a.includes(b) && !b.includes(a))) return false
  const singer = cleanText(musicInfo.singer || '')
  if (singer) {
    const c = cleanText(apiArtist || '')
    if (c && !c.includes(singer) && !singer.includes(c)) return false
  }
  return true
}

function formatDuration(ms) {
  const sec = typeof ms === 'number' ? Math.floor(ms > 1000 ? ms / 1000 : ms) : 0
  if (sec <= 0) return '00:00'
  return `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`
}

function buildSearchKeywords(info) {
  const kws = []
  if (info.singer) kws.push({ kw: `${info.name} ${info.singer}`, strict: true })
  if (info.albumName) kws.push({ kw: `${info.name} ${info.albumName}`, strict: true })
  kws.push({ kw: info.name, strict: false })
  return kws
}

function qualityToLevel(q) {
  if (['flac', 'flac24bit', '24bit', 'hires', 'master'].includes(q)) return 'lossless'
  if (['320k', '192k'].includes(q)) return 'exhigh'
  return 'standard'
}

// ============================================================================
// 子源：星海（全平台，单实现多平台复用）
// 实测状态：可用，但有限流，偶发 503 —— 适合放链首但要允许失败 fallback
// ============================================================================
function makeXinghai(platform) {
  return {
    name: '星海',
    async getUrl(info, quality) {
      const source = XINGHAI_SRC[platform]
      const br = XINGHAI_BR[quality] || '320'
      const id = String(info.id || '')
      if (!source || !id) throw new Error('参数缺失')
      const body = await httpGet(`${XINGHAI_API}&types=url&source=${source}&id=${encodeURIComponent(id)}&br=${br}`)
      // 实测注意：无版权时返回 {"url":"","br":0}，validateUrl 会拦截空串
      return validateUrl(body?.url)
    },
    async getPic(info) {
      // 需要 pic_id 而非 song id，仅在 info.picId 存在时可用
      if (!info.picId) throw new Error('缺少picId')
      const body = await httpGet(`${XINGHAI_API}&types=pic&source=${XINGHAI_SRC[platform]}&id=${encodeURIComponent(info.picId)}`)
      return validateUrl(body?.url)
    },
  }
}

// ============================================================================
// 子源：溯音酷我（搜索式，实测最稳，酷我链主力）
// ============================================================================
const suyinKw = {
  name: '溯音酷我',
  async getUrl(info, quality) {
    const br = SUYIN_KW_BR[quality] || 5
    for (const { kw, strict } of buildSearchKeywords(info)) {
      try {
        const body = await httpGet(`${SUYIN_KW_API}?msg=${encodeURIComponent(kw)}&n=1&br=${br}`)
        const url = body?.data?.url || extractUrlFromMsg(body?.data?.message || body?.message)
        if (url && (!strict || checkSongMatch(body?.data?.song || '', body?.data?.singer || '', info)))
          return validateUrl(url)
      } catch { continue }
    }
    throw new Error('溯音酷我失败')
  },
  async search(keyword) {
    // 注意：该接口 n=页码 逐页返回单条，去重后通常只有几条的量
    const results = []
    for (let page = 1; results.length < 20 && page <= 3; page++) {
      try {
        const body = await httpGet(`${SUYIN_KW_API}?msg=${encodeURIComponent(keyword)}&n=${page}`)
        const d = body?.data
        if (!d?.song) break
        if (!results.some(r => r.name === d.song && r.singer === d.singer)) {
          // 实测：types 数组为该歌真实存在的音质（ff=flac/p=320/h=128），前端可据此灰掉不存在的音质
          const qualitys = [...new Set((d.types || []).map(t =>
            t.bitrate === '2000' || t.level === 'ff' ? 'flac' : t.bitrate === '320' || t.level === 'p' ? '320k' : '128k'
          ))]
          results.push({
            // 优先用纯数字 id（星海/模板源认这个），MUSIC_ 前缀的 rid 是 oiapi 私有格式
            id: d.id || d.rid, name: d.song, singer: d.singer || '',
            albumName: d.album || '', interval: formatDuration(d.time),
            pic: d.picture || '',  // 实测：搜索直接送封面直链，白给的
            source: 'kw',
            qualitys: qualitys.length ? qualitys : ['128k', '320k', 'flac'],
          })
        }
      } catch { break }
    }
    if (!results.length) throw new Error('未找到相关歌曲')
    return results
  },
}

// ============================================================================
// 子源：溯音163（已修正原脚本解析bug：链接在 data.items[].url 而非 data.url）
// 实测：多数热门歌付费 url=null，命中率低，放链尾当彩票
// ============================================================================
const suyin163 = {
  name: '溯音163',
  async getUrl(info) {
    const id = String(info.id || '')
    if (!id) throw new Error('缺少ID')
    const body = await httpGet(`${SUYIN_163_API}?id=${id}`)
    const item = body?.data?.items?.[0]
    return validateUrl(item?.url)
  },
}

// ============================================================================
// 子源：溯音QQ
// 实测状态：oiapi 返回"接口不存在或已下线"——当前必败，先别注册，留着备用
// ============================================================================
const suyinQQ = {
  name: '溯音QQ',
  async getUrl(info, quality) {
    const idStr = String(info.id || '')
    if (!idStr) throw new Error('缺少QQ歌曲ID')
    const qqId = !/^\d+$/.test(idStr) ? { type: 'mid', value: idStr } : { type: 'songid', value: idStr }
    const startBr = SUYIN_QQ_BR[quality] || 5
    const brs = [...new Set([startBr, 4, 5, 7])]
    for (const br of brs) {
      try {
        const params = `key=${SUYIN_QQ_KEY}&type=json&br=${br}&n=1&${qqId.type}=${qqId.value}`
        const body = await httpGet(`${SUYIN_QQ_API}?${params}`)
        const url = body?.data?.music || body?.data?.url || extractUrlFromMsg(body?.data?.message || body?.message)
        if (url) return validateUrl(url)
      } catch { continue }
    }
    throw new Error('溯音QQ失败')
  },
}

// ============================================================================
// 子源：溯音咪咕（搜索式）
// 实测状态：上游报"服务器IP可能被咪咕限制"——当前不可用时注册机制会自动跳过
// ============================================================================
const suyinMg = {
  name: '溯音咪咕',
  async getUrl(info) {
    for (const { kw, strict } of buildSearchKeywords(info)) {
      try {
        const body = await httpGet(`${SUYIN_MG_API}?gm=${encodeURIComponent(kw)}&n=1&num=1&type=json`)
        if (body?.code === 200 && body?.music_url) {
          if (!strict || checkSongMatch(body.title || '', body.artist || '', info))
            return validateUrl(body.music_url)
        }
      } catch { continue }
    }
    throw new Error('溯音咪咕失败')
  },
  async search(keyword) {
    const results = []
    for (let page = 1; results.length < 20 && page <= 3; page++) {
      try {
        const body = await httpGet(`${SUYIN_MG_API}?gm=${encodeURIComponent(keyword)}&n=${page}&num=1&type=json`)
        if (body?.code !== 200 || !body.title) break
        if (!results.some(r => r.name === body.title && r.singer === body.artist)) {
          results.push({
            id: body.id || `mg_${page}`, name: body.title, singer: body.artist || '',
            albumName: body.album || '', interval: body.duration || '00:00',
            pic: '', source: 'mg',
          })
        }
      } catch { break }
    }
    if (!results.length) throw new Error('未找到相关歌曲')
    return results
  },
}

// ============================================================================
// 子源：长青/念心模板
// 实测状态：基本全灭（404 / level参数不兼容 / 超时）——注册了他们也只是占坑，
// 失败会被链式调度跳过，无害但也别指望
// ============================================================================
function makeTemplate(platform, templates, name) {
  return {
    name,
    async getUrl(info, quality) {
      const tpl = templates[platform]
      if (!tpl) throw new Error('模板不支持该平台')
      const id = String(info.id || '')
      if (!id) throw new Error('缺少ID')
      const level = qualityToLevel(quality)
      const url = tpl.replace('{id}', encodeURIComponent(id)).replace('{level}', level)
      const body = await httpGet(url)
      if (typeof body === 'object' && body !== null)
        return validateUrl(body?.url || body?.data?.url || extractUrlFromMsg(JSON.stringify(body)))
      return validateUrl(extractUrlFromMsg(String(body)))
    },
  }
}

// ============================================================================
// 子源：tang QQ音乐（2026-12 实测全链路可用，当前最强源）
// 搜索走QQ官方公开接口（稳定），解析走 tang（VIP歌全音质解锁）
// 实测：付费歌《晴天》给出 fq/standard/hq/pq/sq 五档+伴奏，含封面和LRC歌词
// ============================================================================
const TANG_API = 'https://tang.api.s01s.cn/music_open_api.php'
const QQ_SEARCH_API = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp'

// tang 音质字段 → 偏好链（只向低音质降级，避免用户选320k却拉50MB无损）
const TANG_QUALITY_CHAIN = {
  'flac24bit': ['sq', 'pq', 'hq', 'standard', 'fq'],
  'flac': ['sq', 'pq', 'hq', 'standard', 'fq'],
  '320k': ['hq', 'standard', 'fq'],
  '128k': ['standard', 'fq', 'hq'],
}

const tang = {
  name: 'tang-QQ',
  async getUrl(info, quality) {
    const mid = String(info.id || '')
    if (!mid) throw new Error('缺少songmid')
    const body = await httpGet(`${TANG_API}?mid=${encodeURIComponent(mid)}`)
    if (!body || typeof body !== 'object' || !body.song_mid) {
      throw new Error('tang无数据: ' + (typeof body === 'string' ? body.slice(0, 50) : '空响应'))
    }
    const chain = TANG_QUALITY_CHAIN[quality] || TANG_QUALITY_CHAIN['320k']
    for (const q of chain) {
      // sq/pq/hq/standard/fq 对应字段 song_play_url_{tier}；hq 主字段无后缀
      const url = q === 'hq'
        ? (body.song_play_url_hq || body.song_play_url)
        : body[`song_play_url_${q}`]
      if (url) return validateUrl(url)
    }
    throw new Error('tang无可用音质')
  },
  async getPic(info) {
    // album_pic 也在解析响应里；若搜索已带 pic 则框架根本不会调到这里
    const mid = String(info.id || '')
    if (!mid) throw new Error('缺少songmid')
    const body = await httpGet(`${TANG_API}?mid=${encodeURIComponent(mid)}`)
    return validateUrl(body?.album_pic)
  },
  async search(keyword) {
    // QQ官方公开搜索接口，无需密钥，只需 Referer；曲库=腾讯正版全量库
    const body = await httpGet(
      `${QQ_SEARCH_API}?w=${encodeURIComponent(keyword)}&format=json&p=1&n=20&t=0`,
      { headers: { Referer: 'https://y.qq.com/' } }
    )
    const items = body?.data?.song?.list
    if (!Array.isArray(items) || !items.length) throw new Error('未找到相关歌曲')
    return items.slice(0, 20).map(s => ({
      id: s.songmid || s.media_mid,
      name: (s.songname || '').replace(/<[^>]+>/g, ''),
      singer: (s.singer || []).map(x => x.name).join('/'),
      albumName: (s.albumname || '').replace(/<[^>]+>/g, ''),
      interval: formatDuration(s.interval),
      // QQ封面官方URL模板，搜索阶段白送，无需额外请求
      pic: s.albummid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${s.albummid}.jpg` : '',
      source: 'tx',
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    }))
  },
}

// ============================================================================
// 子源：汽水（搜索+播放+封面一体，实测端到端可用）
// ============================================================================
const qishui = {
  name: '汽水H5',
  async getUrl(info) {
    const id = String(info.id || '')
    if (!id) throw new Error('缺少ID')
    const body = await httpGet(`${QISHUI_H5_API}?track_id=${id}`)
    const songStr = body?.track_player?.video_model
    if (!songStr) throw new Error('汽水H5无数据')
    const song = JSON.parse(songStr).video_list?.[0]
    return validateUrl(song?.main_url)
  },
  async search(keyword) {
    const body = await httpGet(`${QISHUI_SEARCH_API}?keyword=${encodeURIComponent(keyword)}&search_type=music&limit=20&real_offset=0&search_source=qishui`)
    const items = body?.data?.list
    if (!Array.isArray(items) || !items.length) throw new Error('未找到相关歌曲')
    return items.slice(0, 20).map(s => ({
      id: s.item_id, name: s.title || '', singer: s.author_info?.name || '',
      albumName: '', interval: formatDuration(s.duration),
      pic: s.cover_url || '',  // 实测：搜索直接送封面
      source: 'qs',
    }))
  },
}

// ============================================================================
// 注册示例 —— 按你 agent 的实际注册 API 调整这一段
// 框架层链式调度下，每个子源只写单源逻辑，按优先级排进数组即可
// ============================================================================
//
// ★ 推荐：tx 作为聚合搜索的主力平台（官方搜索接口最稳+曲库最全+VIP可解）
// registerProvider('tx', [tang])
// registerProvider('kw', [
//   makeXinghai('kw'),   // 链首：快但限流，失败自动落下一个
//   suyinKw,             // 实测稳定
//   makeTemplate('kw', CHANGQING, '长青'),
//   makeTemplate('kw', NIANXIN, '念心'),
// ])
// registerProvider('wy', [
//   makeXinghai('wy'),
//   suyin163,
//   makeTemplate('wy', CHANGQING, '长青'),
//   makeTemplate('wy', NIANXIN, '念心'),
// ])
// registerProvider('mg', [
//   makeXinghai('mg'),
//   suyinMg,
// ])
// registerProvider('qs', [qishui])
//
// 【实测结论备忘 2026-12-07】
// 当前最强：tang-QQ（搜索官方接口+解析VIP解锁，付费歌五档音质全通，附封面歌词）
// 能出声的：tang、溯音酷我、汽水、星海（仅netease源！tx/kw/kg/mg已被该实例禁用）
// 已死的：CHKSZ全系、溯音QQ、xcvts-qq、长青网易/咪咕、念心全系、酷我直连API（407区域锁）
// 半死的：长青酷狗（level参数不兼容）、溯音163（结构已修正但付费歌url=null）
//
// 【proxy 层注意】QQ CDN(isure6.stream.qqmusic.qq.com)的 content-type 是错的
// （application/x-www-form-urlencoded），转发时需按文件后缀修正为 audio/mp4 或
// audio/flac，否则部分浏览器拒播；vkey 签名链有时效（约2小时），缓存不要超过1小时

export {
  tang, makeXinghai, suyinKw, suyin163, suyinQQ, suyinMg, qishui, makeTemplate,
  CHANGQING, NIANXIN,
}
