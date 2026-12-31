/* eslint-disable no-bitwise */
/**
 * Majestic RP Donation Inventory XP/MC Calculator — Classical CV & 1D DP Engine.
 * Zero neural networks, zero external dependencies. Works identically in Browser & Node.js.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MajesticCV = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CARD_W = 302;
  const CARD_H = 240;

  // Middle rows (y=4..7) get higher weight to sharpen 0 vs 9 and 5 vs 6
  const ROW_WEIGHTS_11 = new Float32Array([
    0.85, 0.85, 0.85, 0.85,
    1.35, 1.35, 1.35, 1.35,
    0.85, 0.85, 0.85
  ]);

  const CAT_ORDER = ['cars', 'kits', 'wheels', 'anim', 'gifts', 'weapons', 'clothes', 'consum'];

  // ---------------- Utilities ----------------

  function decodeB64(b64) {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function decodeFloatArr(u8) {
    const out = new Float32Array(u8.length);
    for (let i = 0; i < u8.length; i++) out[i] = u8[i] / 255.0;
    return out;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = Float32Array.from(arr);
    s.sort();
    const mid = s.length >> 1;
    return (s.length & 1) ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const s = Float32Array.from(arr);
    s.sort();
    const idx = (p / 100.0) * (s.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(s.length - 1, lo + 1);
    const frac = idx - lo;
    return s[lo] + (s[hi] - s[lo]) * frac;
  }

  function rgbaToGray(rgba, W, H) {
    const g = new Float32Array(W * H);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) {
      g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return g;
  }

  function rgbToGray(rgb, W, H) {
    const g = new Float32Array(W * H);
    for (let i = 0, p = 0; i < g.length; i++, p += 3) {
      g[i] = 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2];
    }
    return g;
  }

  function rgbaToRgb(rgba, W, H) {
    const rgb = new Uint8Array(W * H * 3);
    for (let i = 0, p = 0, q = 0; i < W * H; i++, p += 4, q += 3) {
      rgb[q] = rgba[p];
      rgb[q + 1] = rgba[p + 1];
      rgb[q + 2] = rgba[p + 2];
    }
    return rgb;
  }

  // Exact half-pixel-centered bilinear resizers matching tools/build_templates.py
  function resizeGray(src, sw, sh, dw, dh) {
    const dst = new Float32Array(dw * dh);
    for (let y = 0; y < dh; y++) {
      let sy = (y + 0.5) * sh / dh - 0.5;
      if (sy < 0) sy = 0;
      else if (sy > sh - 1) sy = sh - 1;
      const y0 = Math.floor(sy);
      const y1 = y0 + 1 < sh ? y0 + 1 : sh - 1;
      const fy = sy - y0;
      const row0 = y0 * sw;
      const row1 = y1 * sw;
      const drow = y * dw;
      for (let x = 0; x < dw; x++) {
        let sx = (x + 0.5) * sw / dw - 0.5;
        if (sx < 0) sx = 0;
        else if (sx > sw - 1) sx = sw - 1;
        const x0 = Math.floor(sx);
        const x1 = x0 + 1 < sw ? x0 + 1 : sw - 1;
        const fx = sx - x0;
        const v00 = src[row0 + x0];
        const v10 = src[row0 + x1];
        const v01 = src[row1 + x0];
        const v11 = src[row1 + x1];
        const v0 = v00 + (v10 - v00) * fx;
        const v1 = v01 + (v11 - v01) * fx;
        dst[drow + x] = v0 + (v1 - v0) * fy;
      }
    }
    return dst;
  }

  function resizeRGB(src, sw, sh, dw, dh) {
    const dst = new Uint8Array(dw * dh * 3);
    for (let y = 0; y < dh; y++) {
      let sy = (y + 0.5) * sh / dh - 0.5;
      if (sy < 0) sy = 0;
      else if (sy > sh - 1) sy = sh - 1;
      const y0 = Math.floor(sy);
      const y1 = y0 + 1 < sh ? y0 + 1 : sh - 1;
      const fy = sy - y0;
      const row0 = y0 * sw;
      const row1 = y1 * sw;
      const drow = y * dw;
      for (let x = 0; x < dw; x++) {
        let sx = (x + 0.5) * sw / dw - 0.5;
        if (sx < 0) sx = 0;
        else if (sx > sw - 1) sx = sw - 1;
        const x0 = Math.floor(sx);
        const x1 = x0 + 1 < sw ? x0 + 1 : sw - 1;
        const fx = sx - x0;
        const i00 = (row0 + x0) * 3;
        const i10 = (row0 + x1) * 3;
        const i01 = (row1 + x0) * 3;
        const i11 = (row1 + x1) * 3;
        const di = (drow + x) * 3;
        for (let c = 0; c < 3; c++) {
          const v0 = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
          const v1 = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
          dst[di + c] = clamp(Math.round(v0 + (v1 - v0) * fy), 0, 255);
        }
      }
    }
    return dst;
  }

  function cropRGB(src, sw, sh, x0, y0, cw, ch) {
    const out = new Uint8Array(cw * ch * 3);
    for (let y = 0; y < ch; y++) {
      const sy = y0 + y;
      if (sy < 0 || sy >= sh) continue;
      for (let x = 0; x < cw; x++) {
        const sx = x0 + x;
        if (sx < 0 || sx >= sw) continue;
        const si = (sy * sw + sx) * 3;
        const di = (y * cw + x) * 3;
        out[di] = src[si];
        out[di + 1] = src[si + 1];
        out[di + 2] = src[si + 2];
      }
    }
    return out;
  }

  function cropRGBAtoRGB(rgba, sw, sh, x0, y0, cw, ch) {
    const out = new Uint8Array(cw * ch * 3);
    for (let y = 0; y < ch; y++) {
      const sy = y0 + y;
      if (sy < 0 || sy >= sh) continue;
      for (let x = 0; x < cw; x++) {
        const sx = x0 + x;
        if (sx < 0 || sx >= sw) continue;
        const si = (sy * sw + sx) * 4;
        const di = (y * cw + x) * 3;
        out[di] = rgba[si];
        out[di + 1] = rgba[si + 1];
        out[di + 2] = rgba[si + 2];
      }
    }
    return out;
  }

  function cropAndResizeCardTo302x240(rgba, sw, sh, x0, y0, cw, ch) {
    const cropped = cropRGBAtoRGB(rgba, sw, sh, x0, y0, cw, ch);
    if (cw === CARD_W && ch === CARD_H) return cropped;
    return resizeRGB(cropped, cw, ch, CARD_W, CARD_H);
  }

  // ---------------- NCC Helpers ----------------

  function precomputeVec(u8) {
    let sum = 0;
    const n = u8.length;
    for (let i = 0; i < n; i++) sum += u8[i];
    const mean = sum / n;
    const centered = new Float32Array(n);
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = u8[i] - mean;
      centered[i] = d;
      sq += d * d;
    }
    return { c: centered, norm: Math.sqrt(sq) };
  }

  function nccPrecomp(a, b) {
    if (a.norm < 1e-6 || b.norm < 1e-6) return 0;
    let dot = 0;
    const ac = a.c, bc = b.c;
    for (let i = 0; i < ac.length; i++) dot += ac[i] * bc[i];
    return dot / (a.norm * b.norm);
  }

  function nccRGBBest(searchRgb, sw, sh, tplRgb, tw, th, tPre) {
    const tNorm = tPre.norm;
    const tc = tPre.c;
    const n = tw * th * 3;
    let bestSc = -2, bestX = 0, bestY = 0;
    for (let y = 0; y <= sh - th; y++) {
      for (let x = 0; x <= sw - tw; x++) {
        let sum = 0;
        for (let ty = 0; ty < th; ty++) {
          let si = ((y + ty) * sw + x) * 3;
          for (let tx = 0; tx < tw; tx++, si += 3) {
            sum += searchRgb[si] + searchRgb[si + 1] + searchRgb[si + 2];
          }
        }
        const mean = sum / n;
        let dot = 0, sq = 0, ti = 0;
        for (let ty = 0; ty < th; ty++) {
          let si = ((y + ty) * sw + x) * 3;
          for (let tx = 0; tx < tw; tx++, si += 3, ti += 3) {
            const p0 = searchRgb[si] - mean;
            const p1 = searchRgb[si + 1] - mean;
            const p2 = searchRgb[si + 2] - mean;
            sq += p0 * p0 + p1 * p1 + p2 * p2;
            dot += p0 * tc[ti] + p1 * tc[ti + 1] + p2 * tc[ti + 2];
          }
        }
        const pNorm = Math.sqrt(sq);
        const sc = (pNorm > 1e-6 && tNorm > 1e-6) ? dot / (pNorm * tNorm) : 0;
        if (sc > bestSc) {
          bestSc = sc;
          bestX = x;
          bestY = y;
        }
      }
    }
    return { score: bestSc, x: bestX, y: bestY };
  }

  function nccGrayBest(searchG, sw, sh, tplF, tw, th, tPre) {
    const tNorm = tPre.norm;
    const tc = tPre.c;
    const n = tw * th;
    let bestSc = -2, bestX = 0, bestY = 0;
    for (let y = 0; y <= sh - th; y++) {
      for (let x = 0; x <= sw - tw; x++) {
        let sum = 0;
        for (let ty = 0; ty < th; ty++) {
          let si = (y + ty) * sw + x;
          for (let tx = 0; tx < tw; tx++, si++) sum += searchG[si];
        }
        const mean = sum / n;
        let dot = 0, sq = 0, ti = 0;
        for (let ty = 0; ty < th; ty++) {
          let si = (y + ty) * sw + x;
          for (let tx = 0; tx < tw; tx++, si++, ti++) {
            const p = searchG[si] - mean;
            sq += p * p;
            dot += p * tc[ti];
          }
        }
        const pNorm = Math.sqrt(sq);
        const sc = (pNorm > 1e-6 && tNorm > 1e-6) ? dot / (pNorm * tNorm) : 0;
        if (sc > bestSc) {
          bestSc = sc;
          bestX = x;
          bestY = y;
        }
      }
    }
    return { score: bestSc, x: bestX, y: bestY };
  }

  // ---------------- Prepare Templates ----------------

  function prepareTemplates(rawTpl) {
    const crystalRgb = decodeB64(rawTpl.CRYSTAL_TPL.data);
    const mcRgb = decodeB64(rawTpl.MC_TPL.data);
    const kgF = decodeFloatArr(decodeB64(rawTpl.KG_TPL.data));

    function unpackDigitSet(dset) {
      const out = {};
      for (let d = 0; d < 10; d++) {
        const key = String(d);
        const e = dset[key];
        const raw = decodeB64(e.data);
        const per = e.w * e.h;
        const protos = [];
        for (let k = 0; k < e.n; k++) {
          const arr = new Float32Array(per);
          const off = k * per;
          for (let i = 0; i < per; i++) arr[i] = raw[off + i] / 255.0;
          protos.push(arr);
        }
        out[key] = { w: e.w, h: e.h, protos };
      }
      return out;
    }

    const prefixes = rawTpl.WORD_PREFIX_TPLS.map(p => {
      const f = decodeFloatArr(decodeB64(p.data));
      return {
        id: p.id,
        label: p.label,
        cat: p.cat,
        w: p.w,
        h: p.h,
        data: f,
        pre: precomputeVec(f)
      };
    });

    const catalog = rawTpl.KNOWN_CATALOG.map(e => {
      const art = decodeB64(e.art);
      const ttl = decodeB64(e.ttl);
      return {
        title: e.title,
        cat: e.cat,
        note: e.note || '',
        artPre: precomputeVec(art),
        ttlPre: precomputeVec(ttl)
      };
    });

    return {
      crystal: { w: rawTpl.CRYSTAL_TPL.w, h: rawTpl.CRYSTAL_TPL.h, data: crystalRgb, pre: precomputeVec(crystalRgb) },
      mc: { w: rawTpl.MC_TPL.w, h: rawTpl.MC_TPL.h, data: mcRgb, pre: precomputeVec(mcRgb) },
      kg: { w: rawTpl.KG_TPL.w, h: rawTpl.KG_TPL.h, data: kgF, pre: precomputeVec(kgF) },
      digitsSharp: unpackDigitSet(rawTpl.DIGIT_TPLS_SHARP),
      digits720: unpackDigitSet(rawTpl.DIGIT_TPLS_720),
      prefixes,
      artSig: rawTpl.ART_SIG,
      titleSig: rawTpl.TITLE_SIG,
      catalog
    };
  }

  // ---------------- Grid Auto-Detection ----------------

  function computeGapMedProfile(gray, W, H, cols) {
    // Sample interior horizontal strips across the first 3 columns (always populated except possibly bottom)
    const sampleXs = [];
    const nUse = Math.min(3, cols.length);
    for (let i = 0; i < nUse; i++) {
      const pad = Math.max(8, Math.round((cols[i].x1 - cols[i].x0) * 0.05));
      for (let x = cols[i].x0 + pad; x <= cols[i].x1 - pad; x++) {
        sampleXs.push(x);
      }
    }
    const gapMed = new Float32Array(H);
    const buf = new Float32Array(sampleXs.length);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let j = 0; j < sampleXs.length; j++) buf[j] = gray[row + sampleXs[j]];
      buf.sort();
      gapMed[y] = buf[buf.length >> 1];
    }
    return gapMed;
  }

  function findRowTopCandidates(gapMed, H, yMin, yMax, rowPitch) {
    const out = [];
    const lo = Math.max(8, yMin);
    const hi = Math.min(H - 12, yMax);
    let y = lo;
    const minStep = Math.round(rowPitch * 0.72);
    while (y < hi) {
      let aboveSum = 0;
      const aboveArr = [];
      for (let k = -7; k <= -2; k++) aboveArr.push(gapMed[y + k]);
      const above = median(aboveArr);
      const belowArr = [];
      for (let k = 3; k <= 8; k++) belowArr.push(gapMed[y + k]);
      const below = median(belowArr);
      if (gapMed[y] >= 36 && above >= 22.0 && above <= 29.5 && below < above - 1.1) {
        let bestY = y;
        let bestV = gapMed[y];
        for (let k = 1; k <= 2 && y + k < hi; k++) {
          if (gapMed[y + k] > bestV) { bestV = gapMed[y + k]; bestY = y + k; }
        }
        out.push(bestY);
        y = bestY + minStep;
        continue;
      }
      y++;
    }
    return out;
  }

  function findBestGridPhase(gapMed, H, yMin, yMax, rowPitch) {
    let bestP = 0;
    let bestS = -1e9;
    for (let p = 0; p < rowPitch; p++) {
      let s = 0;
      let n = 0;
      for (let y = p; y < yMax; y += rowPitch) {
        if (y < yMin || y < 8 || y + 10 >= H) continue;
        const above = median([gapMed[y - 7], gapMed[y - 6], gapMed[y - 5], gapMed[y - 4], gapMed[y - 3], gapMed[y - 2]]);
        const below = median([gapMed[y + 3], gapMed[y + 4], gapMed[y + 5], gapMed[y + 6], gapMed[y + 7], gapMed[y + 8]]);
        const peak = Math.min(gapMed[y], 68);
        const isTopShape = gapMed[y] >= 35 && above >= 22.0 && above <= 29.5 && below < above - 0.8;
        const scoreY = isTopShape
          ? (peak - above) + 2.0 * Math.min(12, above - below) - 3.0 * Math.abs(above - 25.5)
          : -60;
        s += scoreY;
        n++;
      }
      if (n > 0) {
        s /= n;
        if (s > bestS) {
          bestS = s;
          bestP = p;
        }
      }
    }
    return { phase: bestP, score: bestS };
  }

  function detectGrid(sampleFrames, W, H) {
    // sampleFrames: array of RGBA Uint8ClampedArray/Uint8Array (len >= 1)
    const grays = sampleFrames.map(f => rgbaToGray(f, W, H));
    const yA = Math.round(0.11 * H);
    const yB = Math.round(0.85 * H);
    const colMed = new Float32Array(W);
    const vBuf = new Float32Array(Math.max(1, (yB - yA) * grays.length));

    // Pool vertical samples across frames for clean border peaks even on partial screens
    const strideY = Math.max(1, Math.floor((yB - yA) / 220));
    const ys = [];
    for (let y = yA; y < yB; y += strideY) ys.push(y);
    const pBuf = new Float32Array(ys.length * grays.length);
    for (let x = 0; x < W; x++) {
      let k = 0;
      for (let fi = 0; fi < grays.length; fi++) {
        const g = grays[fi];
        for (let yi = 0; yi < ys.length; yi++) {
          pBuf[k++] = g[ys[yi] * W + x];
        }
      }
      pBuf.sort();
      colMed[x] = pBuf[pBuf.length >> 1];
    }
    const bg = median(colMed.subarray(Math.round(0.15 * W), W));

    // Find sharp local peaks in colMed representing card vertical borders
    const borderXs = [];
    const xStart = Math.round(0.13 * W);
    for (let x = xStart; x < W - 1; x++) {
      const v = colMed[x];
      if (v <= bg + 11) continue;
      let isMax = true;
      for (let d = -2; d <= 2; d++) {
        if (d === 0) continue;
        const xx = x + d;
        if (xx >= 0 && xx < W && colMed[xx] > v) { isMax = false; break; }
      }
      if (isMax) {
        // Avoid adjacent equal-height plateaus
        if (borderXs.length && x - borderXs[borderXs.length - 1] <= 3) {
          if (v > colMed[borderXs[borderXs.length - 1]]) borderXs[borderXs.length - 1] = x;
        } else {
          borderXs.push(x);
        }
      }
    }

    // Build best regular sequence of columns (typically 5)
    let bestCols = [];
    const minCardW = Math.round(0.11 * W);
    const maxCardW = Math.round(0.24 * W);

    for (let i = 0; i < borderXs.length; i++) {
      for (let j = i + 1; j < borderXs.length; j++) {
        const w0 = borderXs[j] - borderXs[i];
        if (w0 < minCardW || w0 > maxCardW) continue;
        // Try chaining columns starting with (borderXs[i], borderXs[j])
        const chain = [{ x0: borderXs[i], x1: borderXs[j] }];
        let expectedGap = null;
        let curEnd = borderXs[j];
        for (let k = j + 1; k < borderXs.length; k++) {
          const gap = borderXs[k] - curEnd;
          const maxGap = Math.max(24, Math.round(0.03 * W));
          if (gap < 3 || gap > maxGap) continue;
          if (expectedGap !== null && Math.abs(gap - expectedGap) > Math.max(6, Math.round(0.004 * W))) continue;
          // Find matching right border at distance ~w0
          let bestR = -1;
          let bestDiff = 1e9;
          for (let m = k + 1; m < borderXs.length; m++) {
            const wm = borderXs[m] - borderXs[k];
            const diff = Math.abs(wm - w0);
            if (diff <= Math.max(8, Math.round(0.005 * W)) && diff < bestDiff) {
              bestDiff = diff;
              bestR = m;
            }
          }
          if (bestR !== -1) {
            if (expectedGap === null) expectedGap = gap;
            chain.push({ x0: borderXs[k], x1: borderXs[bestR] });
            curEnd = borderXs[bestR];
            k = bestR;
          }
        }
        if (chain.length > bestCols.length) {
          bestCols = chain;
        }
      }
    }

    // Fallback to standard 1080p-proportional 5-column Majestic layout if peaks were weak
    if (bestCols.length < 3) {
      const s = W / 1920;
      const base = [[330, 631], [644, 944], [957, 1258], [1271, 1572], [1585, 1885]];
      bestCols = base.map(([a, b]) => ({ x0: Math.round(a * s), x1: Math.round(b * s) }));
    }

    const cardW = Math.round(median(bestCols.map(c => c.x1 - c.x0 + 1)));
    const nominalPitch = Math.round(cardW * 250 / 302);
    const cardH = Math.round(cardW * 240 / 302);

    // Refine exact rowPitch across sample frames using detected horizontal top borders
    const pitches = [];
    const firstTops = [];
    const yMinScan = Math.round(0.095 * H);
    const yMaxScan = Math.round(0.88 * H);
    for (let fi = 0; fi < grays.length; fi++) {
      const gm = computeGapMedProfile(grays[fi], W, H, bestCols);
      const tops = findRowTopCandidates(gm, H, yMinScan, yMaxScan, nominalPitch);
      if (fi === 0 && tops.length) firstTops.push(tops[0]);
      for (let t = 1; t < tops.length; t++) {
        const dp = tops[t] - tops[t - 1];
        if (Math.abs(dp - nominalPitch) <= Math.max(12, Math.round(nominalPitch * 0.06))) {
          pitches.push(dp);
        }
      }
    }
    let rowPitch = nominalPitch;
    if (pitches.length) {
      // Take mode (tie-break toward median)
      const counts = new Map();
      for (const p of pitches) counts.set(p, (counts.get(p) || 0) + 1);
      let bestCnt = -1;
      for (const [p, cnt] of counts.entries()) {
        if (cnt > bestCnt || (cnt === bestCnt && Math.abs(p - nominalPitch) < Math.abs(rowPitch - nominalPitch))) {
          bestCnt = cnt;
          rowPitch = p;
        }
      }
    }

    // Refine gridTopY using frame 0 phase
    const gm0 = computeGapMedProfile(grays[0], W, H, bestCols);
    const ph0 = findBestGridPhase(gm0, H, Math.round(0.095 * H), Math.round(0.86 * H), rowPitch);
    let gridTopY = Math.round(0.10 * H);
    if (firstTops.length && firstTops[0] >= Math.round(0.09 * H) && firstTops[0] <= Math.round(0.14 * H)) {
      gridTopY = firstTops[0];
    } else {
      for (let y = ph0.phase; y < H; y += rowPitch) {
        if (y >= Math.round(0.095 * H) && y <= Math.round(0.14 * H)) {
          gridTopY = y;
          break;
        }
      }
    }

    return {
      W,
      H,
      cols: bestCols,
      cardW,
      cardH,
      rowPitch,
      gridTopY,
      gridSafeBottomY: Math.round(0.895 * H),
      bg,
      sourceRow0TopY: gridTopY
    };
  }

  // ---------------- Scroll Tracker ----------------

  function extractTrackingROI(rgba, grid, dsX) {
    const W = grid.W;
    const x0 = grid.cols[0].x0;
    const x1 = grid.cols[grid.cols.length - 1].x1;
    const y0 = Math.max(0, grid.gridTopY);
    const y1 = Math.min(grid.H, Math.round(0.87 * grid.H));
    const rw = Math.floor((x1 - x0) / dsX);
    const rh = y1 - y0;
    const out = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) {
      const srow = (y0 + y) * W + x0;
      const drow = y * rw;
      for (let x = 0; x < rw; x++) {
        const p = (srow + x * dsX) * 4;
        out[drow + x] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
      }
    }
    return { data: out, w: rw, h: rh };
  }

  function meanAbsDiffROI(a, b) {
    const ad = a.data, bd = b.data;
    let sum = 0;
    const step = 4; // fast subsampled diff check
    let cnt = 0;
    for (let i = 0; i < ad.length; i += step) {
      sum += Math.abs(ad[i] - bd[i]);
      cnt++;
    }
    return sum / cnt;
  }

  function matchVerticalShift(prevROI, currROI, searchMinY, searchMaxY) {
    const w = prevROI.w;
    const h = prevROI.h;
    const bands = [
      [Math.round(0.35 * h), Math.round(0.62 * h), 'mid'],
      [Math.round(0.55 * h), Math.round(0.82 * h), 'bot'],
      [Math.round(0.12 * h), Math.round(0.39 * h), 'top'],
    ];

    const pd = prevROI.data;
    const cd = currROI.data;
    let bestScore = -2;
    let bestDy = 0;
    let bestTag = 'none';

    for (let bi = 0; bi < bands.length; bi++) {
      const [ty0, ty1, tag] = bands[bi];
      const th = ty1 - ty0;
      if (th <= 20 || ty1 > h) continue;
      // Subsample rows by 2 for fast NCC while retaining exact 1px vertical shift accuracy
      const stepY = 2;
      const nRows = Math.ceil(th / stepY);
      const n = nRows * w;

      let pSum = 0;
      for (let ty = 0; ty < th; ty += stepY) {
        const off = (ty0 + ty) * w;
        for (let x = 0; x < w; x++) pSum += pd[off + x];
      }
      const pMean = pSum / n;
      let pSq = 0;
      for (let ty = 0; ty < th; ty += stepY) {
        const off = (ty0 + ty) * w;
        for (let x = 0; x < w; x++) {
          const dv = pd[off + x] - pMean;
          pSq += dv * dv;
        }
      }
      const pNorm = Math.sqrt(pSq);
      if (pNorm < 1e-3) continue;

      const yStart = searchMinY !== undefined ? Math.max(0, searchMinY) : 0;
      const yEnd = searchMaxY !== undefined ? Math.min(h - th, searchMaxY) : h - th;

      // Coarse pass (step 4px) then fine pass (±4px at 1px)
      let cBestSc = -2, cBestY = yStart;
      for (let y = yStart; y <= yEnd; y += 4) {
        let cSum = 0;
        for (let ty = 0; ty < th; ty += stepY) {
          const off = (y + ty) * w;
          for (let x = 0; x < w; x++) cSum += cd[off + x];
        }
        const cMean = cSum / n;
        let dot = 0, cSq = 0;
        for (let ty = 0; ty < th; ty += stepY) {
          const pOff = (ty0 + ty) * w;
          const cOff = (y + ty) * w;
          for (let x = 0; x < w; x++) {
            const pv = pd[pOff + x] - pMean;
            const cv = cd[cOff + x] - cMean;
            dot += pv * cv;
            cSq += cv * cv;
          }
        }
        const sc = cSq > 1e-3 ? dot / (pNorm * Math.sqrt(cSq)) : 0;
        if (sc > cBestSc) { cBestSc = sc; cBestY = y; }
      }

      const fLo = Math.max(yStart, cBestY - 5);
      const fHi = Math.min(yEnd, cBestY + 5);
      for (let y = fLo; y <= fHi; y++) {
        let cSum = 0;
        for (let ty = 0; ty < th; ty += stepY) {
          const off = (y + ty) * w;
          for (let x = 0; x < w; x++) cSum += cd[off + x];
        }
        const cMean = cSum / n;
        let dot = 0, cSq = 0;
        for (let ty = 0; ty < th; ty += stepY) {
          const pOff = (ty0 + ty) * w;
          const cOff = (y + ty) * w;
          for (let x = 0; x < w; x++) {
            const pv = pd[pOff + x] - pMean;
            const cv = cd[cOff + x] - cMean;
            dot += pv * cv;
            cSq += cv * cv;
          }
        }
        const sc = cSq > 1e-3 ? dot / (pNorm * Math.sqrt(cSq)) : 0;
        if (sc > bestScore) {
          bestScore = sc;
          bestDy = ty0 - y;
          bestTag = tag;
        }
      }

      if (bestScore > 0.96) break;
    }

    return { dy: bestDy, score: bestScore, tag: bestTag };
  }

  // ---------------- Row Extraction & Slot Filtering ----------------

  function isSlotOccupied(cardRgb) {
    // Empty Majestic background slots only show faint "M M M" pattern (~20-35 brightness)
    // Check 1: rarity bar pill at top-left (x=12..48, y=10..26)
    let maxRarity = 0;
    for (let y = 10; y <= 26; y++) {
      for (let x = 12; x <= 48; x++) {
        const i = (y * CARD_W + x) * 3;
        const m = Math.max(cardRgb[i], cardRgb[i + 1], cardRgb[i + 2]);
        if (m > maxRarity) maxRarity = m;
      }
    }
    if (maxRarity > 58) return true;

    // Check 2: info / crystal / MC / stack badge at top-right (x=250..294, y=10..56)
    let maxInfo = 0;
    for (let y = 10; y <= 56; y++) {
      for (let x = 250; x <= 294; x++) {
        const i = (y * CARD_W + x) * 3;
        const m = Math.max(cardRgb[i], cardRgb[i + 1], cardRgb[i + 2]);
        if (m > maxInfo) maxInfo = m;
      }
    }
    if (maxInfo > 105) return true;

    // Check 3: crisp card top border contrast vs interior
    let borderSum = 0, interiorSum = 0, cnt = 0;
    for (let x = 40; x < 260; x += 4) {
      const bi = (0 * CARD_W + x) * 3;
      const ii = (5 * CARD_W + x) * 3;
      borderSum += (cardRgb[bi] + cardRgb[bi + 1] + cardRgb[bi + 2]) / 3;
      interiorSum += (cardRgb[ii] + cardRgb[ii + 1] + cardRgb[ii + 2]) / 3;
      cnt++;
    }
    return (borderSum - interiorSum) / cnt > 12;
  }

  function extractRowsFromKeyframes(kfList, grid) {
    // kfList: array of { rgba, dy, cumY, isLast } in chronological order
    const W = grid.W, H = grid.H;
    const dsX = Math.max(2, Math.round(W / 960));

    // Re-match consecutive keyframes directly for minimal cumulative drift
    const kfCum = [0];
    const kfPhase = [];
    const kfGapMeds = [];

    let prevROI = extractTrackingROI(kfList[0].rgba, grid, dsX);
    let g0 = rgbaToGray(kfList[0].rgba, W, H);
    let gm0 = computeGapMedProfile(g0, W, H, grid.cols);
    kfGapMeds.push(gm0);
    kfPhase.push(findBestGridPhase(gm0, H, Math.round(0.095 * H), Math.round(0.86 * H), grid.rowPitch).phase);

    for (let i = 1; i < kfList.length; i++) {
      const currROI = extractTrackingROI(kfList[i].rgba, grid, dsX);
      const m = matchVerticalShift(prevROI, currROI);
      kfCum.push(kfCum[i - 1] + m.dy);
      const gi = rgbaToGray(kfList[i].rgba, W, H);
      const gmi = computeGapMedProfile(gi, W, H, grid.cols);
      kfGapMeds.push(gmi);
      kfPhase.push(findBestGridPhase(gmi, H, Math.round(0.095 * H), Math.round(0.86 * H), grid.rowPitch).phase);
      prevROI = currROI;
    }

    // Align row0TopY cleanly from keyframe 0 phase near gridTopY
    let row0TopY = grid.gridTopY;
    for (let y = kfPhase[0]; y < H; y += grid.rowPitch) {
      if (Math.abs(y - grid.gridTopY) <= Math.round(grid.rowPitch * 0.35)) {
        row0TopY = y;
        break;
      }
    }

    // Assign every full-height visible row observation to an integer row index r
    const rowObs = new Map();
    const minYBase = Math.max(0, row0TopY - 6);
    const maxBottomSafe = grid.gridSafeBottomY;
    const maxBottomTail = Math.round(0.91 * H);

    for (let i = 0; i < kfList.length; i++) {
      const p = kfPhase[i];
      const isTail = i >= kfList.length - 2;
      const bottomLim = isTail ? maxBottomTail : maxBottomSafe;
      for (let y = p; y < H; y += grid.rowPitch) {
        if (y < minYBase) continue;
        if (y + grid.cardH > bottomLim) continue;
        const rFloat = (kfCum[i] + y - row0TopY) / grid.rowPitch;
        const r = Math.round(rFloat);
        if (r < 0) continue;
        if (!rowObs.has(r)) rowObs.set(r, []);
        rowObs.get(r).push({ i, y, absDy: Math.abs(kfList[i].dy || 0), rFloat });
      }
    }

    const rowIndices = Array.from(rowObs.keys()).sort((a, b) => a - b);
    const rows = [];
    const targetCenterY = Math.round(0.35 * H);

    for (const r of rowIndices) {
      const obs = rowObs.get(r);
      // Prefer sharp frame (|dy| <= 6) and vertical center away from header fade / bottom button
      obs.sort((a, b) => {
        const qa = a.absDy <= 6 ? 0 : (a.absDy <= 15 ? 1 : 2);
        const qb = b.absDy <= 6 ? 0 : (b.absDy <= 15 ? 1 : 2);
        if (qa !== qb) return qa - qb;
        return Math.abs(a.y - targetCenterY) - Math.abs(b.y - targetCenterY);
      });
      const best = obs[0];
      const gm = kfGapMeds[best.i];
      let ys = best.y;

      // Local top-border snap within [-22, +26] px to prevent any shifted rows (e.g. rows 34/82)
      const sLo = Math.max(4, ys - 22);
      const sHi = Math.min(H - grid.cardH - 2, ys + 26);
      let snapY = ys;
      let snapBest = -1;
      for (let y = sLo; y <= sHi; y++) {
        if (y < 7 || y + 9 >= H) continue;
        const above = median([gm[y - 6], gm[y - 5], gm[y - 4], gm[y - 3], gm[y - 2]]);
        const below = median([gm[y + 3], gm[y + 4], gm[y + 5], gm[y + 6], gm[y + 7]]);
        if (gm[y] >= 35 && above >= 22 && above <= 29.5 && below < above - 0.8) {
          const score = (Math.min(gm[y], 68) - above) + 2 * Math.min(12, above - below) - 0.15 * Math.abs(y - ys);
          if (score > snapBest) {
            snapBest = score;
            snapY = y;
          }
        }
      }
      // Also guard: if gm[ys] itself is already a strong crisp border >= 42, only move if snap is much stronger
      if (snapBest > 0 && (gm[ys] < 36 || Math.abs(snapY - ys) > 1)) {
        ys = snapY;
      }

      const rgba = kfList[best.i].rgba;
      const cards = [];
      for (let c = 0; c < grid.cols.length; c++) {
        const col = grid.cols[c];
        const cw = col.x1 - col.x0 + 1;
        const cardRgb = cropAndResizeCardTo302x240(rgba, W, H, col.x0, ys, cw, grid.cardH);
        if (isSlotOccupied(cardRgb)) {
          cards.push({ row: r, col: c, rgb: cardRgb });
        }
      }
      rows.push({ row: r, y: ys, kfIdx: best.i, cards });
    }

    return {
      rows,
      kfCount: kfList.length,
      kfCumEnd: kfCum[kfCum.length - 1],
      row0TopY
    };
  }

  /**
   * High-level video stitcher working on a chronological sequence of frames
   * (either pre-decoded array or via tracker callbacks in browser).
   */
  function createScrollSession(grid) {
    const dsX = Math.max(2, Math.round(grid.W / 960));
    const records = []; // { kfIndex, cumY, dy }
    const keyframes = []; // { rgba, dy, cumY }
    let prevROI = null;
    let cumY = 0;
    let lastKfCumY = -1e9;
    const kfStep = Math.max(60, Math.round(0.60 * grid.rowPitch));
    let pendingBest = null; // candidate closest to next keyframe target with lowest |dy|

    return {
      dsX,
      get cumY() { return cumY; },
      get frameCount() { return records.length; },
      get keyframeCount() { return keyframes.length; },

      /**
       * Check a candidate RGBA frame against prevROI without committing yet.
       * Returns { dy, score, diff, tooLarge } so browser adaptive seeker can bisect if needed.
       */
      probe(rgba) {
        const roi = extractTrackingROI(rgba, grid, dsX);
        if (!prevROI) {
          return { roi, dy: 0, score: 1.0, diff: 0, tooLarge: false };
        }
        const diff = meanAbsDiffROI(prevROI, roi);
        if (diff < 0.8) {
          return { roi, dy: 0, score: 1.0, diff, tooLarge: false };
        }
        const m = matchVerticalShift(prevROI, roi);
        const tooLarge = Math.abs(m.dy) > 0.38 * roi.h || m.score < 0.88;
        return { roi, dy: m.dy, score: m.score, diff, tooLarge };
      },

      commit(rgba, probeRes, forceKf) {
        const { roi, dy, score } = probeRes;
        cumY += dy;
        records.push({ cumY, dy, score });
        prevROI = roi;

        if (keyframes.length === 0 || forceKf) {
          keyframes.push({ rgba: new Uint8Array(rgba), dy, cumY });
          lastKfCumY = cumY;
          pendingBest = null;
          return;
        }

        const deltaFromKf = cumY - lastKfCumY;
        if (deltaFromKf >= kfStep * 0.72) {
          // Track lowest-motion candidate inside [0.72 * kfStep .. 1.25 * kfStep]
          if (!pendingBest || Math.abs(dy) < Math.abs(pendingBest.dy)) {
            pendingBest = { rgba: new Uint8Array(rgba), dy, cumY };
          }
          if (deltaFromKf >= kfStep * 1.10 || Math.abs(dy) <= 4) {
            keyframes.push(pendingBest);
            lastKfCumY = pendingBest.cumY;
            pendingBest = null;
          }
        } else if (deltaFromKf < -kfStep * 0.85) {
          // Handle rare upward scroll (add keyframe only if needed)
          keyframes.push({ rgba: new Uint8Array(rgba), dy, cumY });
          lastKfCumY = cumY;
          pendingBest = null;
        }
      },

      finalize(lastRgba) {
        if (pendingBest) {
          keyframes.push(pendingBest);
          pendingBest = null;
        }
        if (lastRgba) {
          const lastKf = keyframes[keyframes.length - 1];
          // Always ensure very last frame is included if scroll moved or diffed
          if (!lastKf || Math.abs(cumY - lastKf.cumY) > 2) {
            keyframes.push({ rgba: new Uint8Array(lastRgba), dy: 0, cumY });
          } else {
            // Replace last keyframe with the crisp final frame
            keyframes[keyframes.length - 1] = { rgba: new Uint8Array(lastRgba), dy: 0, cumY };
          }
        }
        return extractRowsFromKeyframes(keyframes, grid);
      }
    };
  }

  function stitchScreenshots(images, grid) {
    // images: array of { rgba, W, H }
    const W = grid.W, H = grid.H;
    const seenRowSigs = [];
    const rows = [];

    for (let si = 0; si < images.length; si++) {
      const { rgba } = images[si];
      const g = rgbaToGray(rgba, W, H);
      const gm = computeGapMedProfile(g, W, H, grid.cols);
      const tops = findRowTopCandidates(gm, H, Math.round(0.08 * H), H - grid.cardH - 2, grid.rowPitch);

      for (const ys of tops) {
        if (ys + grid.cardH > H) continue;
        // Build compact grayscale signature across row interior for deduplication
        const sigW = 64, sigH = 12;
        const x0 = grid.cols[0].x0;
        const x1 = grid.cols[grid.cols.length - 1].x1;
        const sw = x1 - x0;
        const sub = new Float32Array(sw * grid.cardH);
        for (let y = 0; y < grid.cardH; y++) {
          const srcRow = (ys + y) * W + x0;
          const dstRow = y * sw;
          for (let x = 0; x < sw; x++) sub[dstRow + x] = g[srcRow + x];
        }
        const sig = resizeGray(sub, sw, grid.cardH, sigW, sigH);
        const pre = precomputeVec(sig);

        let isDup = false;
        for (const prevPre of seenRowSigs) {
          if (nccPrecomp(pre, prevPre) > 0.92) {
            isDup = true;
            break;
          }
        }
        if (isDup) continue;
        seenRowSigs.push(pre);

        const rIdx = rows.length;
        const cards = [];
        for (let c = 0; c < grid.cols.length; c++) {
          const col = grid.cols[c];
          const cw = col.x1 - col.x0 + 1;
          const cardRgb = cropAndResizeCardTo302x240(rgba, W, H, col.x0, ys, cw, grid.cardH);
          if (isSlotOccupied(cardRgb)) {
            cards.push({ row: rIdx, col: c, rgb: cardRgb });
          }
        }
        rows.push({ row: rIdx, y: ys, kfIdx: si, cards });
      }
    }
    return { rows, kfCount: images.length };
  }

  // ---------------- Icon, Number & Item Classifier ----------------

  function extractNormalizedStrip(cornerRgb, cw, ch, ly, ix) {
    const bx0 = Math.max(0, ix - 64);
    const bx1 = Math.max(bx0 + 1, ix - 2);
    const by0 = Math.max(0, ly - 2);
    const by1 = Math.min(ch, ly + 19);
    const bw = bx1 - bx0;
    const bh = by1 - by0;
    if (bw < 6 || bh < 11) return null;

    const band = new Float32Array(bw * bh);
    let msum = 0, ysum = 0;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const si = ((by0 + y) * cw + (bx0 + x)) * 3;
        const g = 0.299 * cornerRgb[si] + 0.587 * cornerRgb[si + 1] + 0.114 * cornerRgb[si + 2];
        band[y * bw + x] = g;
        if (g > 90) {
          const m = g - 90;
          msum += m;
          ysum += m * y;
        }
      }
    }
    if (msum < 10) return null;
    const cy = ysum / msum;
    const y0 = clamp(Math.round(cy - 5.0), 0, bh - 11);
    const strip = band.subarray(y0 * bw, (y0 + 11) * bw);
    const bg = percentile(strip, 20);
    const fg = Math.max(bg + 60.0, percentile(strip, 98));
    const norm = new Float32Array(11 * bw);
    const denom = fg - bg;
    for (let i = 0; i < norm.length; i++) {
      norm[i] = clamp((strip[i] - bg) / denom, 0.0, 1.0);
    }
    return { data: norm, w: bw, h: 11 };
  }

  function decodeNumberStrip(strip, digitSet) {
    if (!strip) return '';
    const sw = strip.w;
    const data = strip.data;

    // Column energy sums
    const cs = new Float32Array(sw);
    for (let x = 0; x < sw; x++) {
      let s = 0;
      for (let y = 0; y < 11; y++) s += data[y * sw + x];
      cs[x] = s;
    }
    let firstX = -1, lastX = -1;
    for (let x = 0; x < sw; x++) {
      if (cs[x] > 0.35) {
        if (firstX === -1) firstX = x;
        lastX = x;
      }
    }
    if (firstX === -1) return '';
    const ax0 = Math.max(0, firstX - 1);
    const ax1 = Math.min(sw, lastX + 2);
    const W = ax1 - ax0;

    // Slice active region
    const sub = new Float32Array(11 * W);
    const subColSum = new Float32Array(W);
    const subColSq = new Float32Array(W);
    for (let y = 0; y < 11; y++) {
      for (let x = 0; x < W; x++) {
        const v = data[y * sw + (ax0 + x)];
        sub[y * W + x] = v;
        subColSum[x] += v;
        subColSq[x] += v * v;
      }
    }

    // Whole-strip 1D DP
    const INF = 1e9;
    const dpCost = new Float64Array(W + 1);
    const dpStr = new Array(W + 1);
    dpCost.fill(INF);
    dpCost[0] = 0;
    dpStr[0] = '';

    const segBuf = new Float32Array(11 * 8);

    for (let x = 0; x < W; x++) {
      const baseCost = dpCost[x];
      if (baseCost >= INF) continue;

      // Blank / thousands-space skip transition
      if (subColSum[x] < 1.25) {
        const nc = baseCost + subColSq[x] * 1.4 + 0.02;
        if (nc < dpCost[x + 1]) {
          dpCost[x + 1] = nc;
          dpStr[x + 1] = dpStr[x];
        }
      }

      for (let d = 0; d < 10; d++) {
        const key = String(d);
        const tplEntry = digitSet[key];
        const tw = tplEntry.w;
        const protos = tplEntry.protos;
        const wMin = d === 1 ? 4 : 6;
        const wMax = d === 1 ? 6 : 8;

        for (let w = wMin; w <= wMax; w++) {
          if (x + w > W) continue;
          // Extract segment [0..11, x..x+w] and horizontally resample to tw
          let seg;
          if (w === tw) {
            seg = segBuf;
            for (let y = 0; y < 11; y++) {
              const sOff = y * W + x;
              const dOff = y * tw;
              for (let tx = 0; tx < tw; tx++) seg[dOff + tx] = sub[sOff + tx];
            }
          } else {
            seg = segBuf;
            for (let tx = 0; tx < tw; tx++) {
              let sx = (tx + 0.5) * w / tw - 0.5;
              if (sx < 0) sx = 0;
              else if (sx > w - 1) sx = w - 1;
              const x0 = Math.floor(sx);
              const x1 = x0 + 1 < w ? x0 + 1 : w - 1;
              const fx = sx - x0;
              for (let y = 0; y < 11; y++) {
                const sOff = y * W + x;
                const v0 = sub[sOff + x0];
                const v1 = sub[sOff + x1];
                seg[y * tw + tx] = v0 + (v1 - v0) * fx;
              }
            }
          }

          // Row-weighted MSE across prototypes (take min)
          let minErr = INF;
          const totalPx = 11 * tw;
          for (let pi = 0; pi < protos.length; pi++) {
            const p = protos[pi];
            let sq = 0;
            for (let y = 0; y < 11; y++) {
              const rw = ROW_WEIGHTS_11[y];
              const off = y * tw;
              for (let tx = 0; tx < tw; tx++) {
                const diff = seg[off + tx] - p[off + tx];
                sq += diff * diff * rw;
              }
            }
            const err = sq / totalPx;
            if (err < minErr) minErr = err;
          }

          const nc = baseCost + minErr * w + 0.045;
          if (nc < dpCost[x + w]) {
            dpCost[x + w] = nc;
            dpStr[x + w] = dpStr[x] + key;
          }
        }
      }
    }

    return dpStr[W] || '';
  }

  function decodeSecondLine(cornerRgb, cw, ch, ly, tpl, digitSet) {
    // Check y in [ly+15 .. ly+36] for either [KG] badge or stack count "N шт."
    const by0 = Math.max(0, ly + 15);
    const by1 = Math.min(ch, ly + 37);
    const bh = by1 - by0;
    if (bh < 14) return { hasKG: false, kg: null, stack: null };

    const gFull = new Float32Array(cw * bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < cw; x++) {
        const si = ((by0 + y) * cw + x) * 3;
        gFull[y * cw + x] = 0.299 * cornerRgb[si] + 0.587 * cornerRgb[si + 1] + 0.114 * cornerRgb[si + 2];
      }
    }

    // Search right side (x=90..130) for KG badge
    const sx0 = 90;
    const sw = cw - sx0;
    const kgSearch = new Float32Array(sw * bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < sw; x++) kgSearch[y * sw + x] = gFull[y * cw + sx0 + x];
    }
    const kgMatch = nccGrayBest(kgSearch, sw, bh, tpl.kg.data, tpl.kg.w, tpl.kg.h, tpl.kg.pre);
    if (kgMatch.score > 0.62) {
      const ix = sx0 + kgMatch.x;
      const st = extractNormalizedStrip(cornerRgb, cw, ch, by0 + kgMatch.y, ix);
      const valStr = decodeNumberStrip(st, digitSet);
      const kg = /^\d+$/.test(valStr) ? parseInt(valStr, 10) : null;
      return { hasKG: true, kg, stack: null };
    }

    // Also check "шт." hint on the right (text roughly at x=104..128, small bright white strokes)
    let rightBright = 0;
    for (let y = 0; y < bh; y++) {
      for (let x = 104; x < Math.min(cw, 128); x++) {
        if (gFull[y * cw + x] > 140) rightBright++;
      }
    }
    if (rightBright >= 18) {
      const st = extractNormalizedStrip(cornerRgb, cw, ch, by0 + 1, 106);
      const valStr = decodeNumberStrip(st, digitSet);
      const stk = /^\d+$/.test(valStr) ? parseInt(valStr, 10) : null;
      if (stk && stk >= 1 && stk <= 999) {
        return { hasKG: false, kg: null, stack: stk };
      }
    }

    return { hasKG: false, kg: null, stack: null };
  }

  function isAnimationSilhouette(cardRgb) {
    // White neutral figure centered on dark low-saturation background
    let centerWhite = 0, centerTotal = 0;
    for (let y = 35; y < 180; y += 2) {
      for (let x = 80; x < 222; x += 2) {
        const i = (y * CARD_W + x) * 3;
        const r = cardRgb[i], g = cardRgb[i + 1], b = cardRgb[i + 2];
        const mn = Math.min(r, g, b);
        const mx = Math.max(r, g, b);
        if (mn > 175 && mx - mn < 22) centerWhite++;
        centerTotal++;
      }
    }
    const whiteRatio = centerWhite / centerTotal;
    if (whiteRatio < 0.025) return false;

    let bgSum = 0, bgSat = 0, bgCnt = 0;
    for (let y = 40; y < 170; y += 4) {
      for (let x = 16; x < 64; x += 4) {
        const i = (y * CARD_W + x) * 3;
        const r = cardRgb[i], g = cardRgb[i + 1], b = cardRgb[i + 2];
        bgSum += (r + g + b) / 3;
        bgSat += Math.max(r, g, b) - Math.min(r, g, b);
        bgCnt++;
      }
      for (let x = 238; x < 286; x += 4) {
        const i = (y * CARD_W + x) * 3;
        const r = cardRgb[i], g = cardRgb[i + 1], b = cardRgb[i + 2];
        bgSum += (r + g + b) / 3;
        bgSat += Math.max(r, g, b) - Math.min(r, g, b);
        bgCnt++;
      }
    }
    return (bgSum / bgCnt) < 55 && (bgSat / bgCnt) < 25;
  }

  function classifyUnseenCategory(cardRgb, hasKG, tpl) {
    // Check bottom title line prefixes
    const g = rgbToGray(cardRgb, CARD_W, CARD_H);
    const titleBands = [];
    for (const [ya, yb] of [[196, 211], [211, 226]]) {
      const bw = 135;
      const bh = yb - ya;
      const band = new Float32Array(bw * bh);
      let bright = 0;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const v = g[(ya + y) * CARD_W + (12 + x)];
          band[y * bw + x] = v;
          if (v > 130) bright++;
        }
      }
      if (bright > 20) titleBands.push({ data: band, w: bw, h: bh });
    }

    let bestCat = null;
    let bestSc = 0.72;
    for (const p of tpl.prefixes) {
      for (const b of titleBands) {
        if (b.w < p.w || b.h < p.h) continue;
        const m = nccGrayBest(b.data, b.w, b.h, p.data, p.w, p.h, p.pre);
        if (m.score > bestSc) {
          bestSc = m.score;
          bestCat = p.cat;
        }
      }
    }
    if (bestCat) return bestCat;
    if (hasKG) return 'cars';
    if (isAnimationSilhouette(cardRgb)) return 'anim';
    return 'consum';
  }

  function computeCardSignatures(cardRgb, tpl) {
    const artCrop = cropRGB(cardRgb, CARD_W, CARD_H, 30, 24, 242, 152);
    const artVec = resizeRGB(artCrop, 242, 152, tpl.artSig.w, tpl.artSig.h);

    const ttlCrop = cropRGB(cardRgb, CARD_W, CARD_H, 12, 196, 256, 29);
    const ttlG = rgbToGray(ttlCrop, 256, 29);
    const ttlVecF = resizeGray(ttlG, 256, 29, tpl.titleSig.w, tpl.titleSig.h);
    const ttlVec = new Uint8Array(ttlVecF.length);
    for (let i = 0; i < ttlVecF.length; i++) ttlVec[i] = clamp(Math.round(ttlVecF[i]), 0, 255);

    return {
      artPre: precomputeVec(artVec),
      ttlPre: precomputeVec(ttlVec)
    };
  }

  function analyzeCard(cardRgb, sourceCardH, tpl) {
    const cw = 130, ch = 52;
    const cornerRgb = cropRGB(cardRgb, CARD_W, CARD_H, CARD_W - 135, 4, cw, ch);
    const sw = cw - 85;
    const sh = 44;
    const searchRgb = cropRGB(cornerRgb, cw, ch, 85, 0, sw, sh);

    // RGB color counts in right-side icon band (y=0..40, x=95..130)
    let bluePx = 0, pinkPx = 0;
    for (let y = 0; y < 40; y++) {
      for (let x = 95; x < 130; x++) {
        const i = (y * cw + x) * 3;
        const r = cornerRgb[i], g = cornerRgb[i + 1], b = cornerRgb[i + 2];
        if (b - r > 50 && b > 115) bluePx++;
        if (r - g > 45 && r > 120) pinkPx++;
      }
    }

    const mcRes = nccRGBBest(searchRgb, sw, sh, tpl.mc.data, tpl.mc.w, tpl.mc.h, tpl.mc.pre);
    const xpRes = nccRGBBest(searchRgb, sw, sh, tpl.crystal.data, tpl.crystal.w, tpl.crystal.h, tpl.crystal.pre);

    let kind = 'NONE';
    let matchLoc = null;
    if (bluePx >= 18 && xpRes.score > 0.55 && xpRes.score >= mcRes.score) {
      kind = 'XP';
      matchLoc = xpRes;
    } else if (pinkPx >= 18 && mcRes.score > 0.55 && mcRes.score > xpRes.score) {
      kind = 'MC';
      matchLoc = mcRes;
    }

    if (kind === 'NONE') {
      return { kind: 'NONE', value: 0, note: '', cat: 'none', title: '', matched: false };
    }

    const digitSet = sourceCardH >= 195 ? tpl.digitsSharp : tpl.digits720;
    const ix = 85 + matchLoc.x;
    const st = extractNormalizedStrip(cornerRgb, cw, ch, matchLoc.y, ix);
    const valStr = decodeNumberStrip(st, digitSet);
    const value = /^\d+$/.test(valStr) ? parseInt(valStr, 10) : 0;

    const line2 = decodeSecondLine(cornerRgb, cw, ch, matchLoc.y, tpl, digitSet);

    // Match against KNOWN_CATALOG using artwork + title signatures
    const sigs = computeCardSignatures(cardRgb, tpl);
    let bestCatEntry = null;
    let bestComb = -2;
    let bestTitleNcc = -2;
    let bestArtNcc = -2;

    for (let i = 0; i < tpl.catalog.length; i++) {
      const e = tpl.catalog[i];
      const tNcc = nccPrecomp(sigs.ttlPre, e.ttlPre);
      if (tNcc < 0.72) continue;
      const aNcc = nccPrecomp(sigs.artPre, e.artPre);
      const comb = 0.45 * aNcc + 0.55 * tNcc;
      if (comb > bestComb) {
        bestComb = comb;
        bestTitleNcc = tNcc;
        bestArtNcc = aNcc;
        bestCatEntry = e;
      }
    }

    let title, cat, matched = false;
    let note = '';
    if (line2.hasKG && line2.kg) note = `${line2.kg} кг`;
    else if (line2.stack) note = `${line2.stack} шт.`;

    if (bestCatEntry && ((bestTitleNcc > 0.86 && bestComb > 0.88) || (bestTitleNcc > 0.78 && bestArtNcc > 0.90 && bestComb > 0.89))) {
      title = bestCatEntry.title;
      cat = bestCatEntry.cat;
      matched = true;
      if (!note && bestCatEntry.note) note = bestCatEntry.note;
    } else {
      cat = classifyUnseenCategory(cardRgb, line2.hasKG, tpl);
      title = defaultUnseenTitle(cat, value);
    }

    return {
      kind,
      value,
      note,
      cat,
      title,
      matched,
      hasKG: line2.hasKG,
      stack: line2.stack,
      sigs,
      matchScore: bestComb,
      iconScore: matchLoc.score
    };
  }

  function defaultUnseenTitle(cat, value) {
    const names = {
      cars: 'Транспорт',
      kits: 'Обвес / тюнинг',
      wheels: 'Колёса',
      anim: 'Анимация',
      gifts: 'Подарок',
      weapons: 'Оружие / броня',
      clothes: 'Одежда / акс.',
      consum: 'Предмет'
    };
    return `${names[cat] || 'Предмет'} (${value})`;
  }

  // ---------------- Grouping ----------------

  function clusterUnseenCards(cards) {
    // Merge unseen cards of same (kind, value) with high art+title similarity so duplicates group cleanly!
    const unseen = cards.filter(c => c.kind !== 'NONE' && !c.matched);
    const clusters = [];
    for (const card of unseen) {
      let found = null;
      for (const cl of clusters) {
        if (cl.kind !== card.kind || cl.value !== card.value) continue;
        const tNcc = nccPrecomp(card.sigs.ttlPre, cl.sigs.ttlPre);
        const aNcc = nccPrecomp(card.sigs.artPre, cl.sigs.artPre);
        if (0.45 * aNcc + 0.55 * tNcc > 0.90) {
          found = cl;
          break;
        }
      }
      if (found) {
        card.title = found.title;
        card.cat = found.cat;
      } else {
        const idx = clusters.filter(c => c.cat === card.cat && c.value === card.value).length + 1;
        if (idx > 1) {
          card.title = `${card.title} #${idx}`;
        }
        clusters.push(card);
      }
    }
  }

  function stripGroupPrefix(name) {
    return name
      .replace(/^Анимация\s+/i, '')
      .replace(/^Тату\s+/i, '')
      .replace(/^Причёска:\s*/i, '')
      .replace(/^Кассета:\s*/i, '')
      .replace(/^Граффити:\s*/i, '')
      .replace(/^Брелок:\s*/i, '')
      .replace(/^Рецепт\s+/i, '');
  }

  function getGroupKey(card, groupMinor) {
    const { cat, value, title } = card;
    if (cat === 'anim' && groupMinor) {
      return `anim|${value}|Анимация (разные)`;
    }
    if (groupMinor) {
      if (title.startsWith('Тату ') && value === 600) return `clothes|${value}|Тату Blackwork (разные)`;
      if (title.startsWith('Причёска:') && value === 400) return `clothes|${value}|Причёски (разные)`;
      if (title.startsWith('Кассета:') && (value === 400 || value === 200)) return `consum|${value}|Кассеты / пластинки (разные)`;
      if (title.startsWith('Граффити:') && value === 400) return `consum|${value}|Граффити (разные)`;
      if (title.includes('бронежилет - Скин') && (value === 200 || value === 400 || value === 600)) return `weapons|${value}|Бронежилеты со скином (разные)`;
      if (title.startsWith('Брелок:') && (value === 600 || value === 400)) return `clothes|${value}|Брелоки (разные)`;
      if (title.startsWith('Рецепт ') && value === 200) return `consum|${value}|Рецепты (разные)`;
    }
    return `${cat}|${value}|${title}`;
  }

  function groupCards(cards, kind, groupMinor) {
    const filtered = cards.filter(c => c.kind === kind);
    const map = new Map();

    for (const c of filtered) {
      const gk = getGroupKey(c, groupMinor !== false);
      if (!map.has(gk)) {
        const [, , gTitle] = gk.split('|');
        map.set(gk, {
          id: gk,
          kind: c.kind,
          cat: c.cat,
          xp: c.value,
          title: gTitle,
          count: 0,
          members: [],
          notes: [],
          firstOrder: c.order !== undefined ? c.order : 0,
          repCard: c,
          matched: c.matched
        });
      }
      const g = map.get(gk);
      g.count++;
      g.members.push(c.title);
      if (c.note) g.notes.push(c.note);
    }

    const out = [];
    for (const g of map.values()) {
      const uniqMembers = Array.from(new Set(g.members));
      // Keep exact name for single-card animations!
      let finalTitle = g.title;
      if (g.cat === 'anim' && g.count === 1 && uniqMembers.length === 1) {
        finalTitle = uniqMembers[0];
      }
      let sub = '';
      if (uniqMembers.length > 1) {
        sub = uniqMembers.map(stripGroupPrefix).join(', ');
      } else if (g.notes.length) {
        sub = Array.from(new Set(g.notes)).join(' • ');
      }
      out.push({
        id: g.id,
        kind: g.kind,
        cat: g.cat,
        title: finalTitle,
        sub,
        xp: g.xp,
        count: g.count,
        total: g.xp * g.count,
        firstOrder: g.firstOrder,
        repCard: g.repCard,
        matched: g.matched
      });
    }

    out.sort((a, b) => b.total - a.total || b.xp - a.xp || a.title.localeCompare(b.title, 'ru'));
    return out;
  }

  return {
    CARD_W,
    CARD_H,
    CAT_ORDER,
    prepareTemplates,
    detectGrid,
    createScrollSession,
    extractRowsFromKeyframes,
    stitchScreenshots,
    analyzeCard,
    clusterUnseenCards,
    groupCards,
    resizeRGB,
    resizeGray,
    cropRGB,
    cropAndResizeCardTo302x240,
    isSlotOccupied,
    rgbaToGray
  };
});
