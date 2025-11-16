import puppeteer from 'puppeteer'
import fs from 'node:fs/promises'
import { closestMatch } from 'leven'

const useDiskCache = { passmark: true, promotech: true }

const PASSMARK_URL = 'https://www.cpubenchmark.net/CPU_mega_page.html'
const PROMOTECH_URL = 'https://promotech.app.br/products/cpu'

const sleep = ms => new Promise(r => setTimeout(r, ms))

const normalizeText = s => s?.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim() || ''
const normalizeName = s => normalizeText(s).toUpperCase()
.replace(/\((?:[^()]+|\([^()]*\))*\)/g, ' ')
.replace(/\b(NVIDIA|GEFORCE|AMD|RADEON|ATI|INTEL|GRAPHICS|GPU|SERIES|PCI[- ]?E|PCIEXPRESS)\b/g, ' ')
.replace(/[^A-Z0-9]/g, '')

const extractGpuKey = s => {
    const u = normalizeText(s).toUpperCase()
    let m = u.match(/\b(RTX|GTX)\s*-?\s*(\d{3,4})(?:\s*(TI|SUPER))?\b/)
    if (m) return `${m[1]}${m[2]}${m[3]?.replace(/\s+/g, '') || ''}`
    m = u.match(/\bRX\s*-?\s*(\d{3,4})(?:\s*(XT|XTX))?\b/)
    if (m) return `RX${m[1]}${m[2]?.replace(/\s+/g, '') || ''}`
    m = u.match(/\bARC\s*-?\s*A?\s*(\d{3,4})\b/)
    if (m) return `ARC${m[1]}`
    m = u.match(/\bA\s*-?\s*(380|580|750|770)\b/)
    if (m) return `A${m[1]}`
    m = u.match(/\bQUADRO\s*-?\s*([A-Z]?\d{3,4})\b/)
    if (m) return `QUADRO${m[1]}`
    m = u.match(/\bTITAN\s*[A-Z]*\b/)
    if (m) return normalizeName(m[0])
        return normalizeName(u.replace(/\b(NVIDIA|GEFORCE|AMD|RADEON|ATI|INTEL)\b/g, ''))
}

const autoScroll = async page => {
    let lastHeight = await page.evaluate('document.body.scrollHeight')
    let stable = 0
    let scrollCount = 0;
    while (stable < 3) {
        await page.evaluate('window.scrollTo(0, document.body.scrollHeight)')
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 60000 }).catch(() => {})
        await sleep(800)
        scrollCount++
        console.log(scrollCount)
        const newHeight = await page.evaluate('document.body.scrollHeight')
        stable = newHeight === lastHeight ? stable + 1 : 0
        lastHeight = newHeight
    }
}

const scrapePassMark = async browser => {
    const page = await browser.newPage()

    if (useDiskCache.passmark) {
        console.log(`📦 Loading cached page: cache/passmarkCpuSingleThread.html`);
        const html = await fs.readFile("cache/passmarkCpuSingleThread.html", 'utf8');
        await page.setContent(html, { waitUntil: "domcontentloaded" });
    } else {
        console.log(`🌐 Fetching: ${PASSMARK_URL}`);
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36')
        await page.goto(PASSMARK_URL, { waitUntil: "domcontentloaded" })
        page.select('select.form-control', '-1')
        await sleep(5000)
        const html = await page.content({"waitUntil": "domcontentloaded"})
        console.log(`💾 Cached to: cache/passmarkCpuSingleThread.html`);
        await fs.writeFile("cache/passmarkCpuSingleThread.html", html);
    }

    const rows = await page.evaluate(() => {
        const txt = el => (el?.innerText || '').trim()
        const tables = [...document.querySelectorAll('table')]
        const table = tables.find(t => {
            const headers = [...t.querySelectorAll('thead tr th, tr th')].map(th => th.innerText.trim().toUpperCase())
            return headers.some(h => h.includes('CPU')) && headers.some(h => /(MARK|NAME)/.test(h))
        })
        if (!table) return []
        const headers = [...table.querySelectorAll('thead tr th, tr th')].map(th => th.innerText.trim())
        const H = headers.map(h => h.toUpperCase())
        const nameIdx = H.findIndex(h => /(NAME)/.test(h))
        const g3dIdx = H.findIndex(h => h.includes('THREAD'))
        const multithreadIdx = H.findIndex(h => h.includes('CPU MARK'))
        const bodyRows = [...table.querySelectorAll('tbody tr')]
        const out = []
        for (const tr of bodyRows) {
            const tds = [...tr.querySelectorAll('td')]
            if (!tds.length) continue
            const name = txt(tds[nameIdx >= 0 ? nameIdx : 0])
            const g3dRaw = txt(tds[g3dIdx >= 0 ? g3dIdx : 1]).replace(/[^\d]/g, '')
            const multithread = txt(tds[multithreadIdx >= 0 ? multithreadIdx : 1]).replace(/[^\d]/g, '')
            if (!name || !g3dRaw) continue
            out.push({ name, g3d: Number(g3dRaw), multithread: Number(multithread) })
        }
        return out
    })
    await page.close()
    if (rows.length > 1000) {
        const byCode = new Map()
        const byName = new Map()
        for (const r of rows) {
            const code = extractGpuKey(r.name)
            const existing = byCode.get(code)
            if (!existing) byCode.set(code, { g3d: r.g3d, name: r.name, multithread: r.multithread })
            else {
                if (r.g3d > existing.g3d) byCode.set(code, { g3d: r.g3d, multithread: r.multithread, name: r.name })
            }
            byName.set(normalizeName(r.name), { g3d: r.g3d, multithread: r.multithread, name: r.name })
        }
        console.log('Passmark', byCode.size, byName.size)
        return { byCode, byName }
    }
    throw new Error('Failed to parse PassMark tables: ' + rows.length)
}

const scrapePromotech = async browser => {
    const page = await browser.newPage()
    if (useDiskCache.promotech) {
        console.log(`📦 Loading cached page: cache/promotechCpu.html`);
        const html = await fs.readFile("cache/promotechCpu.html", 'utf8');
        await page.setContent(html, { waitUntil: "domcontentloaded" });
    } else {
        console.log(`🌐 Fetching: ${PROMOTECH_URL}`);
        await page.goto(PROMOTECH_URL, { waitUntil: 'domcontentloaded', timeout: 180000 })
        await autoScroll(page)
        const html = await page.content({"waitUntil": "domcontentloaded"})
        await fs.writeFile("cache/promotechCpu.html", html);
        console.log(`💾 Cached to: cache/promotechCpu.html`);
    }

    const products = await page.evaluate(() => {
        const toNumber = $s => $s.innerText.replace('R$', '').replace(/\s/, '').replace('.','').replace(',','.')
        const buttons = [...document.querySelectorAll('button')].slice(29) // 29 ao 97) de length 100
        buttons.pop()
        buttons.pop()
        buttons.pop()

        const items = []

        for (const $b of buttons) {
            const $price = $b.nextElementSibling
            const $splitPrice = $price.nextElementSibling
            items.push({ model: $b.innerText.split(' (')[0], price: toNumber($price), split: toNumber($splitPrice) })
        }
        return items
    })
    await page.close()

    console.log('Promotech', products.length)
    return products;
}

const merge = (products, g3dIndex) => {
    const fixedMatches = {
    }
    const rows = []
    for (const p of products) {
        let code = extractGpuKey(p.model)
        code = fixedMatches[code] || code

        let entry = g3dIndex.byCode.get(code) || g3dIndex.byCode.get(code.replace(/\d+GB/, ''))
        if (!entry) {
            const norm = normalizeName(p.model)
            entry = g3dIndex.byName.get(norm) || g3dIndex.byName.get(norm.replace(/\d+GB/, ''))
            if (!entry && code) {
                const candidates = []
                for (const [k, v] of g3dIndex.byCode.entries()) {
                    if (k.includes(code) || code.includes(k)) candidates.push({ ...v, key: k })
                }
            let match = closestMatch(code, candidates.map(c => c.key))
            entry = candidates.find(c => c.key === match)
                // if (candidates.length) entry = candidates.sort((a, b) => b.g3d - a.g3d)[0]
            }
        }
        // const g3d = entry?.g3d ||  ? entry.g3d.toLocaleString('en-US') : ''
        if (entry)
            rows.push({ Model: p.model, Matched: entry.name, Price: p.price, Split_Price: p.split, Multithread: entry.multithread, G3DMark: entry.g3d, G3DMarkPrice: (entry.g3d / parseFloat(p.price)).toFixed(2) })
        else console.log(`Not found: ${p.model}`)
    }
    return rows
}

const toCSV = rows => {
    const headers = ['Modelo', 'Encontrado', 'Preço', 'Parcelado', 'Multi Mark', 'Single Mark', 'CPUMark/Preço']
    const keys = ['Model', 'Matched', 'Price', 'Split_Price', 'Multithread', 'G3DMark', 'G3DMarkPrice']
    const esc = s => `"${String(s ?? '').replace(/"/g, '""')}"`
    return [headers.map(esc).join(','), ...rows.map(r => keys.map(h => esc(r[h])).join(','))].join('\n')
}

const run = async () => {
    const browser = await puppeteer.launch({ headless: 'new', defaultViewport: { width: 1280, height: 900 } })
    // const browser = await puppeteer.launch({ devtools: true, defaultViewport: { width: 1280, height: 900 } })

    try {
        const [g3dIndex, products] = await Promise.all([scrapePassMark(browser), scrapePromotech(browser)])
        const merged = merge(products, g3dIndex)
        const csv = toCSV(merged)
        await fs.writeFile('merged_cpu_single_thread_prices.csv', csv, 'utf8')
        // await fs.writeFile('merged_gpu_prices.json', JSON.stringify(merged, null, 2), 'utf8')
        console.table(merged.slice(0, 20))
        console.log(`Rows: ${merged.length}`)
        console.log('Files written: merged_cpu_single_thread_prices.csv')
    } finally {
        await browser.close()
    }
}

run()
