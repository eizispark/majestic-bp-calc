(() => {
  'use strict';

  const CV = window.MajesticCV;
  const TPL = CV.prepareTemplates(window.MAJESTIC_TEMPLATES);

  const CATS = [
    { id: 'all',     label: 'Все' },
    { id: 'cars',    label: 'Авто' },
    { id: 'kits',    label: 'Обвесы и тюнинг' },
    { id: 'wheels',  label: 'Колёса' },
    { id: 'anim',    label: 'Анимации' },
    { id: 'gifts',   label: 'Подарки' },
    { id: 'weapons', label: 'Оружие и броня' },
    { id: 'clothes', label: 'Одежда и акс.' },
    { id: 'consum',  label: 'Расходники и прочее' },
  ];
  const CAT_LABEL = Object.fromEntries(CATS.map(c => [c.id, c.label]));

  // App state
  const state = {
    allCards: [],       // individual analyzed cards with rgb, thumbUrl, fullUrl, checked
    mode: 'XP',         // 'XP' | 'MC'
    activeCat: 'all',
    groupMinor: true,
    sort: 'total_desc',
    search: '',
    rows: [],           // currently grouped rows for active mode
    uncheckedIds: new Set(),
    sourceInfo: '',
    gridInfo: null,
  };

  // DOM helpers
  const $ = id => document.getElementById(id);
  const fmt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nextTick = () => new Promise(r => setTimeout(r, 0));

  function showError(msg) {
    const box = $('errorBox');
    box.textContent = msg;
    box.classList.remove('hidden');
  }
  function clearError() {
    $('errorBox').classList.add('hidden');
    $('errorBox').textContent = '';
  }

  function setProgress(pct, stage, meta = {}) {
    $('progressBar').style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    $('progressPct').textContent = `${Math.round(pct)}%`;
    if (stage) $('progressStage').textContent = stage;
    if (meta.frames !== undefined) $('metaFrames').textContent = fmt(meta.frames);
    if (meta.rows !== undefined) $('metaRows').textContent = fmt(meta.rows);
    if (meta.cards !== undefined) $('metaCards').textContent = fmt(meta.cards);
    if (meta.elapsed !== undefined) $('metaTime').textContent = `${meta.elapsed.toFixed(1)} с`;
    if (meta.grid !== undefined) $('metaGrid').textContent = meta.grid;
  }

  // Convert 302x240 RGB Uint8Array to crisp JPEG data URIs
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = CV.CARD_W;
  fullCanvas.height = CV.CARD_H;
  const fullCtx = fullCanvas.getContext('2d');
  const fullImgData = fullCtx.createImageData(CV.CARD_W, CV.CARD_H);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 160;
  thumbCanvas.height = 112;
  const thumbCtx = thumbCanvas.getContext('2d');

  function makeCardImages(rgb) {
    const d = fullImgData.data;
    for (let i = 0, p = 0, q = 0; i < CV.CARD_W * CV.CARD_H; i++, p += 3, q += 4) {
      d[q] = rgb[p];
      d[q + 1] = rgb[p + 1];
      d[q + 2] = rgb[p + 2];
      d[q + 3] = 255;
    }
    fullCtx.putImageData(fullImgData, 0, 0);
    // Artwork crop: [10..292, 10..195] -> 160x112
    thumbCtx.drawImage(fullCanvas, 10, 10, CV.CARD_W - 20, 185, 0, 0, 160, 112);
    return {
      thumbUrl: thumbCanvas.toDataURL('image/jpeg', 0.84),
      fullUrl: fullCanvas.toDataURL('image/jpeg', 0.88)
    };
  }

  // ---------------- Video Processing ----------------

  function seekVideo(video, timeSec) {
    return new Promise((resolve, reject) => {
      const target = Math.max(0, Math.min(Math.max(0, video.duration - 0.02), timeSec));
      if (Math.abs(video.currentTime - target) < 0.004 && video.readyState >= 2) {
        resolve();
        return;
      }
      let done = false;
      const timer = setTimeout(() => {
        if (!done) { done = true; cleanup(); resolve(); }
      }, 4000);
      const onSeeked = () => {
        if (!done) { done = true; cleanup(); resolve(); }
      };
      const onErr = () => {
        if (!done) { done = true; cleanup(); reject(new Error('Ошибка декодирования кадра видео.')); }
      };
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('error', onErr);
      video.currentTime = target;
    });
  }

  async function processVideo(file) {
    clearError();
    const startTs = performance.now();
    const elapsed = () => (performance.now() - startTs) / 1000;

    $('uploadPanel').classList.add('hidden');
    $('resultsSection').classList.add('hidden');
    $('progressPanel').classList.remove('hidden');
    setProgress(2, 'Открываю видео…', { frames: 0, rows: 0, cards: 0, elapsed: 0, grid: '' });

    const video = $('hiddenVideo');
    const url = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        const onLoaded = () => { cleanup(); resolve(); };
        const onErr = () => { cleanup(); reject(new Error('Браузер не смог открыть этот видеофайл. Попробуй MP4 (H.264) или WebM — либо загрузи серию скриншотов.')); };
        const cleanup = () => {
          video.removeEventListener('loadeddata', onLoaded);
          video.removeEventListener('error', onErr);
        };
        video.addEventListener('loadeddata', onLoaded);
        video.addEventListener('error', onErr);
        video.src = url;
        video.load();
      });

      const W = video.videoWidth;
      const H = video.videoHeight;
      const dur = video.duration;
      if (!W || !H || !isFinite(dur) || dur <= 0) {
        throw new Error('Не удалось определить разрешение или длительность видео.');
      }

      const capCanvas = document.createElement('canvas');
      capCanvas.width = W;
      capCanvas.height = H;
      const capCtx = capCanvas.getContext('2d', { willReadFrequently: true });

      const grabAt = async t => {
        await seekVideo(video, t);
        capCtx.drawImage(video, 0, 0, W, H);
        return new Uint8Array(capCtx.getImageData(0, 0, W, H).data.buffer);
      };

      // Step 1: Detect grid from 4 spread frames
      setProgress(5, 'Определяю сетку карточек…', { elapsed: elapsed(), grid: `${W}×${H}` });
      const sampleTimes = [0, dur * 0.25, dur * 0.5, dur * 0.75];
      const sampleFrames = [];
      for (const st of sampleTimes) {
        sampleFrames.push(await grabAt(st));
        await nextTick();
      }
      const grid = CV.detectGrid(sampleFrames, W, H);
      state.gridInfo = grid;
      setProgress(10, 'Сканирую прокрутку инвентаря…', {
        elapsed: elapsed(),
        grid: `${W}×${H} · ${grid.cols.length} кол. · шаг ${grid.rowPitch}px`
      });

      // Step 2: Adaptive frame scan (dt=0.10s, bisects if jump too big)
      const session = CV.createScrollSession(grid);
      const tEnd = Math.max(0, dur - 0.03);
      let framesDone = 0;

      const f0 = await grabAt(0);
      const p0 = session.probe(f0);
      session.commit(f0, p0, true);
      framesDone++;
      let lastCommittedT = 0;
      let lastRgba = f0;

      async function stepTo(targetT, minDt) {
        const rgba = await grabAt(targetT);
        const pr = session.probe(rgba);
        if (pr.tooLarge && (targetT - lastCommittedT) > minDt) {
          const midT = 0.5 * (lastCommittedT + targetT);
          await stepTo(midT, minDt);
          await stepTo(targetT, minDt);
          return;
        }
        session.commit(rgba, pr, false);
        framesDone++;
        lastCommittedT = targetT;
        lastRgba = rgba;
      }

      const baseDt = 0.10;
      const minDt = 0.032;
      let t = baseDt;
      while (t < tEnd) {
        await stepTo(t, minDt);
        const pct = 10 + 55 * (t / tEnd);
        if (framesDone % 2 === 0) {
          setProgress(pct, 'Сканирую прокрутку инвентаря…', {
            frames: framesDone,
            rows: Math.max(0, Math.round(session.cumY / grid.rowPitch) + 3),
            elapsed: elapsed()
          });
          await nextTick();
        }
        t += baseDt;
      }
      // Always capture very end frame
      if (tEnd - lastCommittedT > 0.02) {
        await stepTo(tEnd, minDt);
      }

      setProgress(68, 'Склеиваю уникальные ряды без дублей…', { frames: framesDone, elapsed: elapsed() });
      await nextTick();

      const stitched = session.finalize(lastRgba);
      await analyzeAndShow(stitched.rows, grid.cardH, `${file.name} (${W}×${H}, ${dur.toFixed(1)} с)`, startTs, framesDone);
    } catch (err) {
      $('progressPanel').classList.add('hidden');
      $('uploadPanel').classList.remove('hidden');
      showError(err && err.message ? err.message : 'Не удалось обработать видео.');
    } finally {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
    }
  }

  // ---------------- Screenshot Processing ----------------

  async function processScreenshots(files) {
    clearError();
    const startTs = performance.now();
    const elapsed = () => (performance.now() - startTs) / 1000;

    $('uploadPanel').classList.add('hidden');
    $('resultsSection').classList.add('hidden');
    $('progressPanel').classList.remove('hidden');
    setProgress(5, `Загружаю скриншоты (${files.length})…`, { frames: 0, rows: 0, cards: 0, elapsed: 0 });

    try {
      const sorted = Array.from(files).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
      const loaded = [];
      let W = 0, H = 0;

      for (let i = 0; i < sorted.length; i++) {
        const bmp = await createImageBitmap(sorted[i]);
        if (!W) { W = bmp.width; H = bmp.height; }
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0, W, H);
        bmp.close();
        const rgba = new Uint8Array(ctx.getImageData(0, 0, W, H).data.buffer);
        loaded.push({ rgba, W, H });
        setProgress(5 + 35 * ((i + 1) / sorted.length), `Загружаю скриншоты (${i + 1}/${sorted.length})…`, { frames: i + 1, elapsed: elapsed() });
        await nextTick();
      }

      if (!loaded.length) throw new Error('Не выбрано ни одного изображения.');

      setProgress(45, 'Определяю сетку карточек…', { elapsed: elapsed(), grid: `${W}×${H}` });
      const grid = CV.detectGrid(loaded.slice(0, 4).map(x => x.rgba), W, H);
      state.gridInfo = grid;
      setProgress(55, 'Удаляю перекрывающиеся ряды…', {
        elapsed: elapsed(),
        grid: `${W}×${H} · ${grid.cols.length} кол. · шаг ${grid.rowPitch}px`
      });
      await nextTick();

      const stitched = CV.stitchScreenshots(loaded, grid);
      await analyzeAndShow(stitched.rows, grid.cardH, `${loaded.length} скрин. (${W}×${H})`, startTs, loaded.length);
    } catch (err) {
      $('progressPanel').classList.add('hidden');
      $('uploadPanel').classList.remove('hidden');
      showError(err && err.message ? err.message : 'Не удалось обработать скриншоты.');
    }
  }

  // ---------------- Analysis & Grouping ----------------

  async function analyzeAndShow(rows, sourceCardH, sourceLabel, startTs, framesDone) {
    const elapsed = () => (performance.now() - startTs) / 1000;
    const totalSlots = rows.reduce((s, r) => s + r.cards.length, 0);
    if (!totalSlots) {
      throw new Error('Карточки донат-инвентаря не найдены. Убедись, что на видео открыт именно раздел «Магазин → Донат-инвентарь».');
    }

    const allCards = [];
    let order = 0;
    let done = 0;

    for (const row of rows) {
      for (const c of row.cards) {
        const res = CV.analyzeCard(c.rgb, sourceCardH, TPL);
        let imgs = { thumbUrl: '', fullUrl: '' };
        if (res.kind !== 'NONE') {
          imgs = makeCardImages(c.rgb);
        }
        allCards.push({
          row: row.row,
          col: c.col,
          order: order++,
          kind: res.kind,
          value: res.value,
          note: res.note,
          cat: res.cat,
          title: res.title,
          matched: res.matched,
          sigs: res.sigs,
          thumbUrl: imgs.thumbUrl,
          fullUrl: imgs.fullUrl,
        });
        done++;
      }
      setProgress(68 + 30 * (done / totalSlots), 'Распознаю кристаллы опыта и цифры…', {
        frames: framesDone,
        rows: rows.length,
        cards: done,
        elapsed: elapsed()
      });
      await nextTick();
    }

    CV.clusterUnseenCards(allCards);

    state.allCards = allCards;
    state.sourceInfo = sourceLabel;
    state.mode = 'XP';
    state.activeCat = 'all';
    state.uncheckedIds.clear();
    $('searchInput').value = '';
    state.search = '';

    rebuildRows();
    updateTopKPIs();
    renderCatBar();
    renderTable();

    setProgress(100, 'Готово!', { frames: framesDone, rows: rows.length, cards: allCards.length, elapsed: elapsed() });
    $('progressPanel').classList.add('hidden');
    $('resultsSection').classList.remove('hidden');
  }

  function rebuildRows() {
    state.rows = CV.groupCards(state.allCards, state.mode, state.groupMinor);
  }

  function getIconHtml(kind) {
    return kind === 'MC' ? '<span class="icon-mc">M</span>' : '<span class="icon-xp"></span>';
  }

  function getFilteredRows() {
    const q = state.search.trim().toLowerCase();
    let list = state.rows.filter(r => {
      if (state.activeCat !== 'all' && r.cat !== state.activeCat) return false;
      if (!q) return true;
      return r.title.toLowerCase().includes(q)
        || (r.sub && r.sub.toLowerCase().includes(q))
        || (CAT_LABEL[r.cat] || '').toLowerCase().includes(q)
        || String(r.xp).includes(q);
    });
    list = list.slice();
    const s = state.sort;
    if (s === 'total_desc') list.sort((a, b) => b.total - a.total || b.xp - a.xp || a.title.localeCompare(b.title, 'ru'));
    else if (s === 'xp_desc') list.sort((a, b) => b.xp - a.xp || b.total - a.total || a.title.localeCompare(b.title, 'ru'));
    else if (s === 'count_desc') list.sort((a, b) => b.count - a.count || b.total - a.total);
    else if (s === 'order_asc') list.sort((a, b) => a.firstOrder - b.firstOrder);
    else if (s === 'title_asc') list.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    return list;
  }

  function updateTopKPIs() {
    const xpCards = state.allCards.filter(c => c.kind === 'XP');
    const mcCards = state.allCards.filter(c => c.kind === 'MC');
    const noneCards = state.allCards.filter(c => c.kind === 'NONE');
    const totalXp = xpCards.reduce((s, c) => s + c.value, 0);
    const totalMc = mcCards.reduce((s, c) => s + c.value, 0);

    $('totalXpVal').textContent = fmt(totalXp);
    $('totalXpCards').textContent = `${fmt(xpCards.length)} карточек`;
    $('totalMcVal').textContent = fmt(totalMc);
    $('totalMcCards').textContent = `${fmt(mcCards.length)} карточек`;
    $('totalAllCards').textContent = fmt(state.allCards.length);
    $('totalNoneCards').textContent = `${fmt(noneCards.length)} без распыления`;
    $('scanResBadge').textContent = state.gridInfo ? `${state.gridInfo.W}×${state.gridInfo.H}` : '';

    $('kpiXp').classList.toggle('active-xp', state.mode === 'XP');
    $('kpiMc').classList.toggle('active-mc', state.mode === 'MC');

    updateSelectedKPI();
  }

  function updateSelectedKPI() {
    let selCards = 0, selVal = 0;
    for (const r of state.rows) {
      if (!state.uncheckedIds.has(r.id)) {
        selCards += r.count;
        selVal += r.total;
      }
    }
    $('selLabel').textContent = state.mode === 'XP' ? 'Выбрано к распылу (XP)' : 'Выбрано (MC)';
    $('selCountBadge').textContent = `${fmt(selCards)} карт.`;
    $('selTotalVal').textContent = fmt(selVal);
    $('selTotalVal').parentElement.style.color = state.mode === 'XP' ? '#60a5fa' : '#f472b6';
    $('selIcon').className = state.mode === 'XP' ? 'icon-xp' : 'icon-mc';
    $('selIcon').textContent = state.mode === 'XP' ? '' : 'M';
  }

  function renderCatBar() {
    const bar = $('catBar');
    bar.innerHTML = '';
    for (const c of CATS) {
      const subset = c.id === 'all' ? state.rows : state.rows.filter(r => r.cat === c.id);
      const cards = subset.reduce((s, r) => s + r.count, 0);
      const total = subset.reduce((s, r) => s + r.total, 0);
      if (c.id !== 'all' && cards === 0) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      const activeCls = state.activeCat === c.id ? (state.mode === 'XP' ? 'active' : 'active-mc') : '';
      btn.className = `cat-chip ${activeCls}`;
      btn.innerHTML = `${esc(c.label)}<span class="tabular">${cards} · ${fmt(total)}</span>`;
      btn.onclick = () => {
        state.activeCat = c.id;
        renderCatBar();
        renderTable();
      };
      bar.appendChild(btn);
    }
  }

  function renderTable() {
    const list = getFilteredRows();
    const tbody = $('tableBody');
    const iconHtml = getIconHtml(state.mode);
    let visCards = 0, visTotal = 0;

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Ничего не найдено по текущему фильтру.</td></tr>`;
      $('visRows').textContent = '0';
      $('visCards').textContent = '0';
      $('visTotal').textContent = '0';
      updateSelectedKPI();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of list) {
      visCards += r.count;
      visTotal += r.total;
      const checked = !state.uncheckedIds.has(r.id);

      const tr = document.createElement('tr');
      if (!checked) tr.className = 'unchecked';
      tr.dataset.rowId = r.id;

      const thumb = r.repCard ? r.repCard.thumbUrl : '';
      tr.innerHTML = `
        <td class="col-check">
          <input type="checkbox" class="row-check" ${checked ? 'checked' : ''} data-id="${esc(r.id)}" />
        </td>
        <td class="col-img">
          <img class="thumb" src="${thumb}" alt="${esc(r.title)}" loading="lazy" data-zoom="${esc(r.id)}" />
        </td>
        <td>
          <div class="item-title" data-edit-title="${esc(r.id)}" title="Двойной клик — изменить название">${esc(r.title)}</div>
          <div class="item-meta">
            <span class="cat-badge cat-${esc(r.cat)}">${esc(CAT_LABEL[r.cat] || r.cat)}</span>
            ${r.sub ? `<span class="item-sub">${esc(r.sub)}</span>` : ''}
            ${!r.matched ? `<span class="unmatched-tag" title="Новой карточки не было в базовом словаре — проверь или переименуй двойным кликом">не в базе</span>` : ''}
          </div>
        </td>
        <td class="num-right tabular">
          ${r.count > 1 ? `<span class="count-pill">×${r.count}</span>` : '1'}
        </td>
        <td class="num-right tabular">
          <span class="unit-val" data-edit-val="${esc(r.id)}" title="Двойной клик — изменить число">${fmt(r.xp)}${iconHtml}</span>
        </td>
        <td class="num-right tabular total-val">
          ${fmt(r.total)}${iconHtml}
        </td>
      `;
      frag.appendChild(tr);
    }

    tbody.innerHTML = '';
    tbody.appendChild(frag);
    $('visRows').textContent = fmt(list.length);
    $('visCards').textContent = fmt(visCards);
    $('visTotal').textContent = `${fmt(visTotal)} ${state.mode}`;
    updateSelectedKPI();
  }

  function findRow(id) {
    return state.rows.find(r => r.id === id);
  }

  function openModal(row) {
    if (!row || !row.repCard) return;
    $('modalImg').src = row.repCard.fullUrl || row.repCard.thumbUrl;
    $('modalTitle').textContent = row.title;
    $('modalSub').textContent = (row.count > 1 ? `Карточек: ${row.count} · ` : '') + (row.sub || CAT_LABEL[row.cat] || '');
    $('modalVal').innerHTML = `${fmt(row.total)}${getIconHtml(state.mode)}`;
    $('modal').classList.remove('hidden');
  }

  function closeModal() {
    $('modal').classList.add('hidden');
  }

  // Inline editing for title or value (updates all underlying cards in group!)
  function startInlineEdit(targetEl, row, field) {
    if (targetEl.querySelector('input')) return;
    const input = document.createElement('input');
    input.className = 'inline-edit';
    input.type = field === 'value' ? 'number' : 'text';
    input.value = field === 'value' ? String(row.xp) : row.title;
    input.style.width = field === 'value' ? '92px' : '240px';
    targetEl.textContent = '';
    targetEl.appendChild(input);
    input.focus();
    input.select();

    const commit = () => {
      const members = state.allCards.filter(c => {
        if (c.kind !== row.kind) return false;
        const gKey = CV.groupCards([c], row.kind, state.groupMinor)[0]?.id;
        return gKey === row.id;
      });
      if (field === 'value') {
        const nv = parseInt(input.value, 10);
        if (!isNaN(nv) && nv >= 0) {
          for (const m of members) m.value = nv;
        }
      } else {
        const nt = input.value.trim();
        if (nt) {
          for (const m of members) {
            m.title = nt;
            m.matched = true;
          }
        }
      }
      rebuildRows();
      updateTopKPIs();
      renderCatBar();
      renderTable();
    };

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') renderTable();
    });
  }

  // ---------------- Export (Standalone HTML & CSV) ----------------

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
  }

  function exportCSV() {
    const list = getFilteredRows();
    const lines = [['Категория', 'Название', 'Подробности', 'Карточек', `За 1 шт (${state.mode})`, `Итого (${state.mode})`, 'Выбрано'].join(';')];
    for (const r of list) {
      const q = s => `"${String(s || '').replace(/"/g, '""')}"`;
      const sel = state.uncheckedIds.has(r.id) ? 'Нет' : 'Да';
      lines.push([q(CAT_LABEL[r.cat] || r.cat), q(r.title), q(r.sub), r.count, r.xp, r.total, sel].join(';'));
    }
    downloadBlob('\uFEFF' + lines.join('\r\n'), `majestic_${state.mode.toLowerCase()}_report.csv`, 'text/csv;charset=utf-8');
  }

  function exportStandaloneHTML() {
    const xpRows = CV.groupCards(state.allCards, 'XP', state.groupMinor).map(r => ({
      cat: r.cat,
      title: r.title,
      sub: r.sub,
      xp: r.xp,
      count: r.count,
      total: r.total,
      img: r.repCard ? r.repCard.thumbUrl : '',
      checked: !state.uncheckedIds.has(r.id)
    }));
    const totalXp = xpRows.reduce((s, r) => s + r.total, 0);
    const totalCards = xpRows.reduce((s, r) => s + r.count, 0);
    const mcTotal = state.allCards.filter(c => c.kind === 'MC').reduce((s, c) => s + c.value, 0);
    const dataJson = JSON.stringify(xpRows).replace(/</g, '\\u003c');

    const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Majestic RP — Отчёт распыления (${fmt(totalXp)} XP)</title>
<style>
body{margin:0;background:#0d0e12;color:#eef0f5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:14px;padding:16px}
.wrap{max-width:1100px;margin:0 auto}
.card{background:#16181f;border:1px solid #252834;border-radius:12px;padding:16px;margin-bottom:14px}
.head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:center}
h1{margin:0;font-size:20px}.muted{color:#8b92a5;font-size:12px;margin-top:4px}
.kpi{display:flex;gap:10px;flex-wrap:wrap}.kbox{background:#0d0e12;border:1px solid #252834;border-radius:8px;padding:8px 12px}
.kv{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}
.xp{display:inline-block;width:10px;height:12px;background:linear-gradient(145deg,#93c5fd,#3b82f6,#1d4ed8);clip-path:polygon(50% 0,100% 35%,78% 100%,22% 100%,0 35%);margin-left:3px;vertical-align:-1px}
table{width:100%;border-collapse:collapse}th,td{padding:8px 10px;border-bottom:1px solid #252834;text-align:left;vertical-align:middle}
th{color:#8b92a5;font-size:12px;background:#12141b}img{width:88px;height:62px;object-fit:cover;border-radius:6px;border:1px solid #252834;display:block}
.r{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.off{opacity:.4}
.badge{font-size:11px;padding:2px 6px;border-radius:4px;background:rgba(148,163,184,.14);color:#cbd5e1;margin-right:6px}
input[type=text]{background:#0d0e12;border:1px solid #252834;color:#eef0f5;border-radius:8px;padding:6px 10px;font-size:12px;width:240px}
</style></head><body><div class="wrap">
<div class="card"><div class="head"><div><h1>Донат-инвентарь Majestic RP — Отчёт</h1>
<div class="muted">${esc(state.sourceInfo)} · ${fmt(totalCards)} карточек с опытом · отдельно ${fmt(mcTotal)} MC</div></div>
<div class="kpi"><div class="kbox"><div class="muted">Всего XP</div><div class="kv">${fmt(totalXp)}<span class="xp"></span></div></div>
<div class="kbox" style="border-color:#3b82f6"><div class="muted">Выбрано (<span id="sc">0</span>)</div><div class="kv" style="color:#60a5fa"><span id="sx">0</span><span class="xp"></span></div></div></div></div>
<div style="margin-top:12px"><input id="q" type="text" placeholder="Поиск по названию…"></div></div>
<div class="card" style="padding:0;overflow:auto"><table><thead><tr><th>✓</th><th>Фото</th><th>Предмет</th><th class="r">Шт.</th><th class="r">За 1 шт.</th><th class="r">Итого</th></tr></thead><tbody id="tb"></tbody></table></div>
</div><script>
const L=${JSON.stringify(CAT_LABEL)};const D=${dataJson};const f=n=>n.toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g,' ');
const e=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
function up(){let c=0,x=0;D.forEach(d=>{if(d.checked){c+=d.count;x+=d.total}});sc.textContent=f(c);sx.textContent=f(x)}
function rn(){const s=q.value.trim().toLowerCase();tb.innerHTML='';D.filter(d=>!s||d.title.toLowerCase().includes(s)||(d.sub||'').toLowerCase().includes(s)).forEach((d,i)=>{
const tr=document.createElement('tr');if(!d.checked)tr.className='off';
tr.innerHTML='<td><input type="checkbox" '+(d.checked?'checked':'')+'></td><td><img src="'+d.img+'"></td><td><b>'+e(d.title)+'</b><div class="muted" style="margin-top:3px"><span class="badge">'+e(L[d.cat]||d.cat)+'</span>'+e(d.sub)+'</div></td><td class="r">'+(d.count>1?'×'+d.count:'1')+'</td><td class="r">'+f(d.xp)+'<span class="xp"></span></td><td class="r"><b>'+f(d.total)+'</b><span class="xp"></span></td>';
tr.querySelector('input').onchange=ev=>{d.checked=ev.target.checked;tr.className=d.checked?'':'off';up()};tb.appendChild(tr)});up()}
q.oninput=rn;rn();
<\/script></body></html>`;

    downloadBlob(html, `majestic_bp_xp_${totalXp}.html`, 'text/html;charset=utf-8');
  }

  // ---------------- Event Wiring ----------------

  function handleFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const files = Array.from(fileList);
    const videos = files.filter(f => f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(f.name));
    const images = files.filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name));

    if (videos.length) {
      processVideo(videos[0]);
    } else if (images.length) {
      processScreenshots(images);
    } else {
      showError('Неподдерживаемый формат файла. Загрузи видео (.mp4 / .webm / .mov) или скриншоты (.png / .jpg).');
    }
  }

  const dropzone = $('dropzone');
  const fileInput = $('fileInput');

  $('pickBtn').onclick = e => { e.stopPropagation(); fileInput.accept = 'video/*,image/png,image/jpeg,image/webp'; fileInput.click(); };
  $('pickScreenshotsBtn').onclick = e => { e.stopPropagation(); fileInput.accept = 'image/png,image/jpeg,image/webp'; fileInput.click(); };
  dropzone.onclick = () => { fileInput.accept = 'video/*,image/png,image/jpeg,image/webp'; fileInput.click(); };
  dropzone.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } };

  fileInput.onchange = () => {
    handleFiles(fileInput.files);
    fileInput.value = '';
  };

  dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });

  $('kpiXp').onclick = () => {
    if (state.mode === 'XP') return;
    state.mode = 'XP';
    state.activeCat = 'all';
    rebuildRows();
    updateTopKPIs();
    renderCatBar();
    renderTable();
  };
  $('kpiMc').onclick = () => {
    if (state.mode === 'MC') return;
    state.mode = 'MC';
    state.activeCat = 'all';
    rebuildRows();
    updateTopKPIs();
    renderCatBar();
    renderTable();
  };

  $('searchInput').addEventListener('input', e => { state.search = e.target.value; renderTable(); });
  $('sortSelect').addEventListener('change', e => { state.sort = e.target.value; renderTable(); });
  $('groupToggleBtn').onclick = () => {
    state.groupMinor = !state.groupMinor;
    $('groupToggleBtn').classList.toggle('active', state.groupMinor);
    rebuildRows();
    renderCatBar();
    renderTable();
  };

  $('checkAllBtn').onclick = () => {
    for (const r of getFilteredRows()) state.uncheckedIds.delete(r.id);
    renderTable();
  };
  $('uncheckAllBtn').onclick = () => {
    for (const r of getFilteredRows()) state.uncheckedIds.add(r.id);
    renderTable();
  };

  $('exportHtmlBtn').onclick = exportStandaloneHTML;
  $('exportCsvBtn').onclick = exportCSV;
  $('newScanBtn').onclick = () => {
    $('resultsSection').classList.add('hidden');
    $('uploadPanel').classList.remove('hidden');
    clearError();
  };

  $('tableBody').addEventListener('change', e => {
    if (e.target.classList.contains('row-check')) {
      const id = e.target.dataset.id;
      if (e.target.checked) state.uncheckedIds.delete(id);
      else state.uncheckedIds.add(id);
      e.target.closest('tr').classList.toggle('unchecked', !e.target.checked);
      updateSelectedKPI();
    }
  });

  $('tableBody').addEventListener('click', e => {
    const id = e.target.dataset.zoom;
    if (id !== undefined) openModal(findRow(id));
  });

  $('tableBody').addEventListener('dblclick', e => {
    const tid = e.target.dataset.editTitle;
    if (tid !== undefined) {
      const row = findRow(tid);
      if (row) startInlineEdit(e.target, row, 'title');
      return;
    }
    const vid = e.target.dataset.editVal;
    if (vid !== undefined) {
      const row = findRow(vid);
      if (row) startInlineEdit(e.target, row, 'value');
    }
  });

  $('modal').onclick = closeModal;
  $('modalCard').onclick = e => e.stopPropagation();
  $('modalCloseBtn').onclick = closeModal;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
})();
