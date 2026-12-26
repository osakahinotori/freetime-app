// ===== 空き時間カレンダー画像の描画 =====
(function () {
  const THEMES = {
    patriots: { brand: "#002244", free: "#c60c30", freeInk: "#ffffff", accent: "#c60c30" },
    teal:   { brand: "#0f766e", free: "#5eead4", freeInk: "#0f3d38", accent: "#0d9488" },
    indigo: { brand: "#4338ca", free: "#c7d2fe", freeInk: "#312e81", accent: "#6366f1" },
    rose:   { brand: "#be123c", free: "#fecdd3", freeInk: "#881337", accent: "#e11d48" },
    mono:   { brand: "#1f2937", free: "#d1d5db", freeInk: "#111827", accent: "#4b5563" },
  };
  const WD = ["日", "月", "火", "水", "木", "金", "土"];
  const FONT = "-apple-system, 'Hiragino Sans', 'Noto Sans JP', sans-serif";

  function fmtTime(d) {
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  function fmtDateLabel(d) {
    return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`;
  }
  // 日曜と祝日は赤、土曜は青。holidays は "YYYY-MM-DD" の集合（祝日）。祝日が土曜でも赤を優先する。
  function dayColor(d, holidays) {
    const w = d.getDay();
    if (w === 0 || (holidays && holidays.has(dateKey(d)))) return "#dc2626";
    return w === 6 ? "#2563eb" : "#44403c";
  }
  function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // 表示する時間帯の範囲（時・24超あり＝翌日）を決定。
  function hourBounds(days, opts) {
    if (opts && opts.dayStartHour != null && opts.dayEndHour != null) {
      return [Math.floor(opts.dayStartHour), Math.ceil(opts.dayEndHour)];
    }
    let min = 24, max = 0, any = false;
    for (const day of days) {
      for (const s of day.slots) {
        any = true;
        min = Math.min(min, s.sh != null ? s.sh : s.start.getHours() + s.start.getMinutes() / 60);
        const eh = s.eh != null ? s.eh : s.end.getHours() + s.end.getMinutes() / 60;
        max = Math.max(max, eh === 0 ? 24 : eh);
      }
    }
    if (!any) return [8, 22];
    return [Math.floor(min), Math.ceil(Math.max(max, min + 1))];
  }

  // メイン描画。canvas を所定サイズにして描画。
  // opts: { title, rangeStart, rangeEnd, layout, theme, dayStartHour, dayEndHour }
  function render(canvas, days, opts) {
    const theme = THEMES[opts.theme] || THEMES.patriots;
    const layout = opts.layout || "hybrid";
    const showGrid = layout === "grid" || layout === "hybrid";
    const showList = layout === "list" || layout === "hybrid";

    let DPR = opts.scale || 4;   // 描画後に端末のcanvas上限内で最大化する
    const W = 1000;              // 論理幅(px)
    const pad = 36;
    const headerH = 104;

    // --- 高さを内容から見積もり ---
    const [h0, h1] = hourBounds(days, opts);
    const hourCount = Math.max(1, h1 - h0);
    const gridRowH = 40;          // 1時間あたりの高さ（読みやすく広め）
    const dayHeaderH = 48;
    // 1段＝1週間（7日）で区切る。8日なら 7+1、14日なら 7+7。
    // 15日以上は paginate() で複数枚に分けるので、1枚は最大2段（14日）に収まる。
    const maxColsPerBand = 7;
    const bands = [];
    for (let i = 0; i < days.length; i += maxColsPerBand) bands.push(days.slice(i, i + maxColsPerBand));
    if (!bands.length) bands.push([]);
    // 1段だけなら日数ぶんで幅いっぱいに、2段以上なら7日基準にして上下の列幅をそろえる
    const colsPerBand = bands.length > 1 ? maxColsPerBand : Math.max(1, days.length);
    const bandGap = 40;
    const oneGridH = dayHeaderH + hourCount * gridRowH;
    const gridH = showGrid ? bands.length * oneGridH + (bands.length - 1) * bandGap : 0;

    // --- リスト部（2列レイアウト・日付ごとに時間帯チップを横並び）を事前レイアウト ---
    const meas = document.createElement("canvas").getContext("2d");
    meas.font = `700 15px ${FONT}`;
    const chipH = 36, chipGap = 8, rowGap = 14, gutter = 30, dateColW = 100;
    const colWL = (W - pad * 2 - gutter) / 2;   // 1カラムの幅
    const chipAvail = colWL - dateColW;          // カラム内でチップに使える幅
    const dayChips = [];
    let listBodyH = 0;
    if (showList) {
      for (const d of days) {
        const chips = d.slots.length
          ? d.slots.map((s) => ({ txt: `${fmtTime(s.start)}–${fmtTime(s.end)}` }))
          : [{ txt: "空きなし", empty: true }];
        chips.forEach((c) => (c.w = Math.ceil(meas.measureText(c.txt).width) + 26));
        let rows = 1, x = 0;
        for (const c of chips) {
          if (x > 0 && x + c.w > chipAvail) { rows++; x = 0; }
          x += c.w + chipGap;
        }
        dayChips.push({ day: d, chips, rows, h: rows * (chipH + chipGap) - chipGap });
      }
      // 段組み：前半の日付を左カラム・後半を右カラムに縦に並べる（左右のバランスを取り縦を短く）
      const splitAt = Math.ceil(dayChips.length / 2);
      const colH = (list) => list.reduce((a, dc) => a + dc.h + rowGap + 10, 0);
      listBodyH = Math.max(colH(dayChips.slice(0, splitAt)), colH(dayChips.slice(splitAt)));
    }
    const listHeaderH = 40;
    const listH = showList ? listHeaderH + listBodyH : 0;

    // --- 一言メモ（見出しの下の帯）。字幅で折り返し、最大3行 ---
    const memoFont = `600 20px ${FONT}`, memoLineH = 30, memoPadX = 22;
    const memoLines = [];
    const memoText = String(opts.memo || "").trim();
    if (memoText) {
      meas.font = memoFont;
      const maxW = W - pad * 2 - memoPadX * 2;
      let line = "";
      for (const ch of memoText) {
        if (line && meas.measureText(line + ch).width > maxW) { memoLines.push(line); line = ""; }
        line += ch;
      }
      if (line) memoLines.push(line);
      if (memoLines.length > 3) { memoLines.length = 3; memoLines[2] = memoLines[2].slice(0, -1) + "…"; }
    }
    const memoBoxH = memoLines.length ? memoLines.length * memoLineH + 24 : 0;
    const memoBlock = memoLines.length ? memoBoxH + 24 : 0;

    const totalH = headerH + memoBlock + (showGrid ? gridH + 28 : 0) + (showList ? listH + 4 : 0) + pad;

    // --- 解像度(DPR)を端末のcanvas上限内で最大化して400dpiでも鮮明に ---
    // 端末ごとにcanvas面積の上限がある。超えるとブラウザ内部で縮小され画像が粗くなるため、
    // 上限ぎりぎりまでDPRを上げ、超えそうなら自動で下げてクリアな画像を保つ。
    //  iOS Safari … 約16.7M px が硬い上限／Android Chrome … メモリ依存だがもっと大きい
    const ua = navigator.userAgent || "";
    const isIOS = /iP(hone|ad|od)/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(ua);
    const MAX_CANVAS_PX = isIOS ? 16000000 : isAndroid ? 44000000 : 64000000;
    const fit = Math.sqrt(MAX_CANVAS_PX / (W * totalH));
    DPR = Math.max(3, Math.min(fit, 12));
    if (W * totalH * DPR * DPR > MAX_CANVAS_PX) DPR = fit; // 上限超過なら面積に合わせる

    // 実機がそのサイズのcanvasを本当に確保できるか検証し、ダメなら自動で段階的に下げる。
    // （UA判定が外れても・端末が想定より非力でも、必ず鮮明＝縮小されない画像になるようにする）
    let ctx;
    for (let attempt = 0; ; attempt++) {
      canvas.width = Math.round(W * DPR);
      canvas.height = Math.round(totalH * DPR);
      ctx = canvas.getContext("2d");
      let ok = false;
      if (ctx) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(canvas.width - 1, canvas.height - 1, 1, 1); // 端のピクセルを書いて
        try { ok = ctx.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data[3] !== 0; } // 読み戻せるか
        catch (e) { ok = false; }
      }
      if (ok || DPR <= 2 || attempt >= 8) break;
      DPR *= 0.85; // 確保できなかった→1段下げて再挑戦
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(canvas.width / W, canvas.height / totalH);
    ctx.textBaseline = "alphabetic";

    // 背景
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, totalH);

    // ===== ヘッダー =====
    ctx.fillStyle = theme.brand;
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = theme.accent;
    ctx.fillRect(0, headerH - 5, W, 5); // 下端のアクセントライン
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 32px ${FONT}`;
    ctx.fillText(opts.title || "空き時間のご案内", pad, 50);
    ctx.font = `500 18px ${FONT}`;
    const rs = new Date(opts.rangeStart), re = new Date(opts.rangeEnd);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    // 複数枚に分かれるときは、その枚が担当する日付だけを見出しに出す
    const multi = opts.pageCount > 1 && days.length > 0;
    const rangeTxt = multi
      ? `${fmtDateLabel(days[0].date)} 〜 ${fmtDateLabel(days[days.length - 1].date)}`
      : `${fmtDateLabel(rs)} ${fmtTime(rs)} 〜 ${fmtDateLabel(re)} ${fmtTime(re)}`;
    ctx.fillText(rangeTxt, pad, 80);
    if (multi) {
      ctx.font = `700 16px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillText(`${opts.pageIndex + 1} / ${opts.pageCount} 枚目`, W - pad, 80);
      ctx.textAlign = "left";
    }
    // 凡例（右上）
    ctx.font = `700 15px ${FONT}`;
    const legendTxt = "＝ 空き時間";
    const ltw = ctx.measureText(legendTxt).width;
    const lx = W - pad - ltw - 26;
    roundRect(ctx, lx, 36, 20, 20, 5);
    ctx.fillStyle = theme.free;
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillText(legendTxt, lx + 26, 52);

    // ===== 一言メモ =====
    if (memoLines.length) {
      const my = headerH + 24;
      roundRect(ctx, pad, my, W - pad * 2, memoBoxH, 12);
      ctx.fillStyle = "#f3f5f7";
      ctx.fill();
      ctx.fillStyle = theme.accent;
      ctx.fillRect(pad, my, 6, memoBoxH);
      ctx.fillStyle = "#1e293b";
      ctx.font = memoFont;
      memoLines.forEach((ln, i) => ctx.fillText(ln, pad + memoPadX, my + 12 + 22 + i * memoLineH));
    }

    let y = headerH + memoBlock + 28;

    // ===== グリッド（多日程は複数段に分割） =====
    if (showGrid) {
      const axisW = 56;
      const gx = pad + axisW;
      const gw = W - pad - gx;
      const colW = gw / colsPerBand; // 全段で列幅を統一（比較しやすく、潰れない）

      const drawBand = (bandDays, topY) => {
        const gy = topY + dayHeaderH;
        const bandW = colW * bandDays.length;

        // 列の交互背景（読みやすさ）
        for (let c = 0; c < bandDays.length; c++) {
          if (c % 2 === 1) {
            ctx.fillStyle = "#f8fafc";
            ctx.fillRect(gx + c * colW, gy, colW, hourCount * gridRowH);
          }
        }

        // 時間軸の目盛り（12時・18時・0時は強調ライン）
        for (let h = h0; h <= h1; h++) {
          const hh = ((h % 24) + 24) % 24;
          const ly = gy + (h - h0) * gridRowH;
          const isNoon = hh === 12, isEve = hh === 18, isMid = hh === 0;
          if (isNoon || isEve) {
            ctx.strokeStyle = isNoon ? theme.accent : theme.brand;
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 2.5;
          } else if (isMid) {
            ctx.strokeStyle = "#94a3b8";
            ctx.lineWidth = 2;
          } else {
            ctx.strokeStyle = "#e7e5e4";
            ctx.lineWidth = 1;
          }
          ctx.beginPath();
          ctx.moveTo(gx, ly);
          ctx.lineTo(gx + bandW, ly);
          ctx.stroke();
          ctx.globalAlpha = 1;
          // 時刻ラベル（強調時刻は太字＋色）
          ctx.textAlign = "right";
          if (isNoon || isEve) {
            ctx.fillStyle = isNoon ? theme.accent : theme.brand;
            ctx.font = `800 14px ${FONT}`;
          } else if (isMid) {
            ctx.fillStyle = "#64748b";
            ctx.font = `700 13px ${FONT}`;
          } else {
            ctx.fillStyle = "#a8a29e";
            ctx.font = `500 13px ${FONT}`;
          }
          ctx.fillText(`${hh}:00`, gx - 9, ly + 5);
          ctx.textAlign = "left";
        }

        // 列ヘッダ＋縦罫線＋空きブロック
        for (let c = 0; c < bandDays.length; c++) {
          const day = bandDays[c];
          const cx = gx + c * colW;
          // 列ヘッダ
          ctx.fillStyle = dayColor(day.date, opts.holidays);
          ctx.font = `700 16px ${FONT}`;
          ctx.textAlign = "center";
          ctx.fillText(fmtDateLabel(day.date), cx + colW / 2, topY + 30);
          ctx.textAlign = "left";
          // 縦罫線
          ctx.strokeStyle = "#e7e5e4";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, gy);
          ctx.lineTo(cx, gy + hourCount * gridRowH);
          ctx.stroke();

          // 空きブロック（sh/eh = 論理日0:00からの時間。24超＝翌日）
          for (const s of day.slots) {
            const sh = s.sh != null ? s.sh : s.start.getHours() + s.start.getMinutes() / 60;
            let eh = s.eh != null ? s.eh : s.end.getHours() + s.end.getMinutes() / 60;
            if (s.eh == null && eh === 0) eh = 24;
            const by = gy + (sh - h0) * gridRowH;
            const bh = Math.max(7, (eh - sh) * gridRowH);
            roundRect(ctx, cx + 4, by, colW - 8, bh, 7);
            ctx.fillStyle = theme.free;
            ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255,0.85)";
            ctx.lineWidth = 1.5;
            ctx.stroke();

            // ブロック内の時刻表示：開始を上端・終了を下端に太字で
            ctx.fillStyle = theme.freeInk;
            ctx.textAlign = "center";
            if (bh >= 52) {
              ctx.font = `800 14px ${FONT}`;
              ctx.fillText(fmtTime(s.start), cx + colW / 2, by + 19);
              ctx.fillText(fmtTime(s.end), cx + colW / 2, by + bh - 8);
              if (bh >= 86) { // 高さに余裕があれば中央に「〜」
                ctx.font = `600 12px ${FONT}`;
                ctx.globalAlpha = 0.75;
                ctx.fillText("〜", cx + colW / 2, by + bh / 2 + 5);
                ctx.globalAlpha = 1;
              }
            } else if (bh >= 20) {
              ctx.font = `800 12px ${FONT}`;
              ctx.fillText(`${fmtTime(s.start)}–${fmtTime(s.end)}`, cx + colW / 2, by + bh / 2 + 4.5);
            }
            ctx.textAlign = "left";
          }
        }
        // 外枠
        ctx.strokeStyle = "#d6d3d1";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(gx, gy, bandW, hourCount * gridRowH);
      };

      for (let b = 0; b < bands.length; b++) {
        const topY = y + b * (oneGridH + bandGap);
        // 段の区切り線：日付がどこで次の段に続くかを明示する。
        // 罫線(実線)と区別できるよう破線にして、時間軸を含む幅いっぱいに引く。
        if (b > 0) {
          const sepY = topY - bandGap / 2;
          ctx.strokeStyle = "#94a3b8";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(pad, sepY);
          ctx.lineTo(W - pad, sepY);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        drawBand(bands[b], topY);
      }
      y += gridH + 28;
    }

    // ===== リスト（日付ごとに時間帯チップを横並び＝縦に伸びない） =====
    if (showList) {
      ctx.fillStyle = theme.brand;
      ctx.font = `800 19px ${FONT}`;
      ctx.fillText("空き時間", pad, y + 6);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(pad, y + 14, 44, 4);
      y += listHeaderH;

      // 2列レイアウト：日付を左→右→次の行…と流し込み、縦の伸びを半減
      const drawDayEntry = (dc, x0, ty) => {
        const day = dc.day;
        ctx.fillStyle = dayColor(day.date, opts.holidays);
        ctx.font = `700 16px ${FONT}`;
        ctx.fillText(fmtDateLabel(day.date), x0, ty + chipH / 2 + 6);
        let x = x0 + dateColW, cy = ty;
        for (const c of dc.chips) {
          if (x > x0 + dateColW && x + c.w > x0 + dateColW + chipAvail) {
            x = x0 + dateColW;
            cy += chipH + chipGap;
          }
          roundRect(ctx, x, cy, c.w, chipH, 10);
          if (c.empty) {
            ctx.fillStyle = "#f1f5f9";
            ctx.fill();
            ctx.fillStyle = "#94a3b8";
          } else {
            ctx.fillStyle = theme.free;
            ctx.fill();
            ctx.fillStyle = theme.freeInk;
          }
          ctx.font = `700 15px ${FONT}`;
          ctx.fillText(c.txt, x + 13, cy + chipH / 2 + 5.5);
          x += c.w + chipGap;
        }
      };
      // 段組み描画：前半を左カラム・後半を右カラムへ縦に流し込む
      const splitAt2 = Math.ceil(dayChips.length / 2);
      const columns = [
        { list: dayChips.slice(0, splitAt2), x0: pad },
        { list: dayChips.slice(splitAt2), x0: pad + colWL + gutter },
      ];
      let maxY = y;
      for (const col of columns) {
        let cy0 = y;
        for (const dc of col.list) {
          drawDayEntry(dc, col.x0, cy0);
          cy0 += dc.h + rowGap;
          // カラム内の区切り線
          ctx.strokeStyle = "#f1f5f9";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(col.x0, cy0 - rowGap / 2);
          ctx.lineTo(col.x0 + colWL, cy0 - rowGap / 2);
          ctx.stroke();
          cy0 += 10;
        }
        maxY = Math.max(maxY, cy0);
      }
      // 中央の仕切り線
      if (columns[1].list.length) {
        ctx.strokeStyle = "#e2e8f0";
        ctx.beginPath();
        ctx.moveTo(pad + colWL + gutter / 2, y - 4);
        ctx.lineTo(pad + colWL + gutter / 2, maxY - rowGap);
        ctx.stroke();
      }
      y = maxY;
    }

    return { width: canvas.width, height: canvas.height };
  }

  // 出力を複数枚に分ける。1枚 = 最大2段 × 7日 = 14日。
  // 1枚目から順に14日ぶんで埋めて、あふれた分を次の枚に回す（例: 15日 → 14日 + 1日）。
  function paginate(days, perPage) {
    perPage = perPage || 14;
    if (days.length <= perPage) return [days];
    const pages = [];
    for (let i = 0; i < days.length; i += perPage) pages.push(days.slice(i, i + perPage));
    return pages;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  window.Renderer = { render, paginate };
})();
