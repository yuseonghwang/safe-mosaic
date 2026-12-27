/* 안심모자이크 (Safe Mosaic) — app.js
 * 모든 이미지 처리는 이 브라우저 안의 Canvas에서만 이루어집니다.
 * 외부 서버·CDN·폰트·API 요청은 0건입니다. */
(function () {
  'use strict';

  /* ───────────────────────── 상수 ───────────────────────── */
  var MAX_FILE_BYTES = 20 * 1024 * 1024; // 20MB
  var MAX_SIDE = 2400;                   // 작업용 캔버스 긴 변 상한(px)
  var FONT_STACK = '"Noto Sans KR","Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic","NanumGothic",sans-serif';
  var ACCEPT_EXT = ['png', 'jpg', 'jpeg', 'webp'];
  var MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

  var STYLES = {
    mosaic: {
      id: 'mosaic', name: '모자이크', label: '모자이크 블록 크기',
      min: 6, max: 60, step: 2, def: 20, unit: 'px',
      help: '블록이 클수록 더 거칠게 가려져요.'
    },
    blur: {
      id: 'blur', name: '블러', label: '블러 반경',
      min: 2, max: 50, step: 1, def: 14, unit: 'px',
      help: '반경이 클수록 더 넓게 흐려져요.'
    },
    black: {
      id: 'black', name: '검정 박스', label: '검은 박스 불투명도',
      min: 50, max: 100, step: 5, def: 100, unit: '%',
      help: '불투명도 100%면 완전히 가려요.'
    },
    sticker: {
      id: 'sticker', name: '안내 스티커', label: '스티커 글자 크기',
      min: 12, max: 48, step: 2, def: 22, unit: 'px',
      help: '흰 바탕에 "개인정보 가림" 안내가 붙어요.'
    }
  };

  /* ───────────────────────── 상태 ───────────────────────── */
  var W = 0, H = 0;              // 작업 캔버스 크기(px)
  var origCanvas = null;         // 원본 (작업 해상도)
  var workCanvas = null;         // 원본 + 가리기 적용
  var masks = [];                // {x, y, w, h, style, strength} — 0~1 정규화 좌표
  var history = [];              // Undo용 masks 스냅샷 배열
  var activeStyle = 'mosaic';
  var strengthByStyle = { mosaic: 20, blur: 14, black: 100, sticker: 22 };
  var quality = 92;
  var compareOn = false;
  var drag = null;               // {id, x0, y0, x1, y1}
  var displayW = 0, displayH = 0; // 화면에 그려진 캔버스 크기(css px)
  var fileInfo = { name: '', size: 0, type: '', label: '' };
  var sampleToken = 0;

  /* ───────────────────────── DOM 도우미 ───────────────────────── */
  function $(id) { return document.getElementById(id); }

  function showError(msg) {
    var el = $('load-error');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }
  function hideError() {
    var el = $('load-error');
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
  }

  function formatBytes(n) {
    if (!n || n < 0) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* ───────────────────────── 샘플 이미지 (가상 송장) ───────────────────────── */
  function generateSampleCanvas() {
    var c = document.createElement('canvas');
    c.width = 900;
    c.height = 1150;
    var g = c.getContext('2d');

    // 배경
    g.fillStyle = '#e6edf3';
    g.fillRect(0, 0, 900, 1150);
    g.fillStyle = '#d3dee8';
    for (var dy = 18; dy < 1150; dy += 38) {
      for (var dx = 18; dx < 900; dx += 38) {
        g.beginPath();
        g.arc(dx, dy, 2, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 종이 카드
    g.save();
    g.shadowColor = 'rgba(15, 27, 45, 0.20)';
    g.shadowBlur = 26;
    g.shadowOffsetY = 10;
    roundRectPath(g, 46, 46, 808, 1058, 22);
    g.fillStyle = '#ffffff';
    g.fill();
    g.restore();

    // 헤더
    g.save();
    g.beginPath();
    g.moveTo(68, 46);
    g.lineTo(832, 46);
    g.arcTo(854, 46, 854, 68, 22);
    g.lineTo(854, 186);
    g.lineTo(46, 186);
    g.lineTo(46, 68);
    g.arcTo(46, 46, 68, 46, 22);
    g.closePath();
    g.fillStyle = '#0f766e';
    g.fill();
    g.restore();

    // 택배 상자 아이콘
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 4;
    g.lineJoin = 'round';
    roundRectPath(g, 88, 86, 56, 50, 8);
    g.stroke();
    g.beginPath();
    g.moveTo(88, 100);
    g.lineTo(116, 114);
    g.lineTo(144, 100);
    g.moveTo(116, 114);
    g.lineTo(116, 136);
    g.stroke();

    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#ffffff';
    g.font = '800 40px ' + FONT_STACK;
    g.fillText('택배 송장 · 주문 확인서', 168, 112);
    g.fillStyle = '#c7f3ec';
    g.font = '500 22px ' + FONT_STACK;
    g.fillText('가상 샘플 이미지 — 실제 개인정보가 들어 있지 않아요', 168, 150);

    function label(t, y) {
      g.fillStyle = '#0f766e';
      g.font = '700 22px ' + FONT_STACK;
      g.fillText(t, 92, y);
    }
    function divider(y) {
      g.strokeStyle = '#e2e8f0';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(92, y);
      g.lineTo(808, y);
      g.stroke();
    }

    // 보내는 사람
    label('보내는 사람', 236);
    g.fillStyle = '#0f1b2d';
    g.font = '800 34px ' + FONT_STACK;
    g.fillText('박서연', 92, 286);
    g.fillStyle = '#334155';
    g.font = '600 28px ' + FONT_STACK;
    g.fillText('010-0000-1111', 92, 332);
    g.fillStyle = '#475569';
    g.font = '500 24px ' + FONT_STACK;
    g.fillText('서울특별시 마포구 샘플로 12, 101동 502호', 92, 374);
    divider(408);

    // 받는 사람
    label('받는 사람', 452);
    g.fillStyle = '#0f1b2d';
    g.font = '800 46px ' + FONT_STACK;
    g.fillText('김민수', 92, 514);
    g.fillStyle = '#0f1b2d';
    g.font = '700 34px ' + FONT_STACK;
    g.fillText('010-0000-2222', 92, 566);
    g.fillStyle = '#334155';
    g.font = '500 26px ' + FONT_STACK;
    g.fillText('부산광역시 해운대구 예시로 34, 202동 1101호', 92, 612);
    g.fillStyle = '#64748b';
    g.font = '500 22px ' + FONT_STACK;
    g.fillText('요청: 문 앞에 놓아 주세요', 92, 650);
    divider(684);

    // 주문 정보 박스
    roundRectPath(g, 92, 712, 716, 262, 16);
    g.fillStyle = '#f1f5f9';
    g.fill();

    var rows = [
      ['운송장 번호', '1234-5678-9012', 756, '700 26px '],
      ['상품', '무선 이어폰 (화이트) · 1개', 808, '600 24px '],
      ['결제 금액', '48,900원', 860, '700 24px '],
      ['결제 계좌', '한빛은행 000-000-000000', 912, '600 24px ']
    ];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      g.fillStyle = '#64748b';
      g.font = '500 22px ' + FONT_STACK;
      g.fillText(r[0], 122, r[2]);
      g.fillStyle = '#0f1b2d';
      g.font = r[3] + FONT_STACK;
      g.fillText(r[1], 350, r[2]);
    }

    // 가짜 바코드
    var bx = 92;
    var y0 = 1004, bh = 52;
    var widths = [3, 1, 2, 1, 4, 2, 1, 3, 1, 2, 4, 1, 1, 3, 2, 1, 4, 2, 1, 2, 3, 1, 2, 1, 4, 1, 3, 2, 1, 2, 3, 1, 1, 4, 2, 1];
    g.fillStyle = '#0f1b2d';
    var k = 0;
    while (bx < 520) {
      var bw = widths[k % widths.length];
      if (k % 2 === 0) g.fillRect(bx, y0, bw, bh);
      bx += bw + 2;
      k++;
    }

    g.fillStyle = '#94a3b8';
    g.font = '500 20px ' + FONT_STACK;
    g.fillText('이 이미지는 모자이크 연습용으로 만든 가상 샘플입니다.', 92, 1082);

    return c;
  }

  function loadSample() {
    hideError();
    var sample = generateSampleCanvas();
    var token = ++sampleToken;
    var info = {
      name: 'sample_invoice.png',
      size: 0,
      type: 'image/png',
      label: '샘플 PNG',
      naturalW: sample.width,
      naturalH: sample.height
    };
    setSource(sample, info, { hasExif: false, hasGps: false, isSample: true }, true);
    // 용량 표시용(비동기)
    sample.toBlob(function (blob) {
      if (token !== sampleToken) return;
      if (blob && fileInfo.name === 'sample_invoice.png') {
        fileInfo.size = blob.size;
        $('info-size').textContent = formatBytes(blob.size);
      }
    }, 'image/png');
  }

  /* ───────────────────────── 파일 불러오기 ───────────────────────── */
  function loadFile(file) {
    hideError();
    if (!file) return;
    var ext = ((file.name || '').split('.').pop() || '').toLowerCase();
    var okExt = ACCEPT_EXT.indexOf(ext) >= 0;
    var okType = /^image\/(png|jpeg|webp)$/.test(file.type || '');
    if (!okExt && !okType) {
      showError('PNG · JPG · JPEG · WEBP 이미지 파일만 불러올 수 있어요.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showError('파일이 너무 커요. 20MB 이하의 이미지를 골라 주세요.');
      return;
    }

    var reader = new FileReader();
    reader.onerror = function () {
      showError('파일을 읽지 못했어요. 다시 시도해 주세요.');
    };
    reader.onload = function () {
      var buffer = reader.result;
      var exif = null;
      try {
        exif = parseExif(buffer);
      } catch (err) {
        exif = { hasExif: false, hasGps: false, parseError: true };
      }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var nw = img.naturalWidth || img.width;
        var nh = img.naturalHeight || img.height;
        if (!nw || !nh) {
          showError('이미지를 읽지 못했어요. 다른 파일을 골라 주세요.');
          return;
        }
        sampleToken++;
        var sc = Math.min(1, MAX_SIDE / Math.max(nw, nh));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(nw * sc));
        c.height = Math.max(1, Math.round(nh * sc));
        var cctx = c.getContext('2d');
        cctx.imageSmoothingEnabled = true;
        cctx.imageSmoothingQuality = 'high';
        cctx.drawImage(img, 0, 0, c.width, c.height);

        var typeLabel = ext === 'jpg' || ext === 'jpeg' ? 'JPEG' : ext.toUpperCase();
        if (!typeLabel && file.type) typeLabel = file.type.replace('image/', '').toUpperCase();
        setSource(c, {
          name: file.name || 'photo',
          size: file.size,
          type: file.type || '',
          label: typeLabel,
          naturalW: nw,
          naturalH: nh
        }, exif, false);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        showError('이 형식의 이미지는 브라우저에서 열 수 없어요. PNG · JPG · WEBP로 다시 저장해 주세요.');
      };
      img.src = url;
    };
    reader.readAsArrayBuffer(file);
  }

  /* ───────────────────────── EXIF / GPS 간이 파서 ───────────────────────── */
  function parseExif(buffer) {
    var res = {
      hasExif: false, hasGps: false, make: '', model: '', software: '',
      dateTime: '', dateTimeOriginal: '', orientation: 0, lens: '', gps: null
    };
    if (!buffer || buffer.byteLength < 12) return res;
    var dv = new DataView(buffer);
    if (dv.getUint16(0, false) !== 0xFFD8) return res; // JPEG 아님
    var len = dv.byteLength;
    var off = 2;
    while (off + 4 <= len) {
      if (dv.getUint8(off) !== 0xFF) { off++; continue; }
      var marker = dv.getUint8(off + 1);
      if (marker === 0xFF) { off++; continue; }
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
      if (marker === 0xDA) break; // 이미지 데이터 시작
      var segLen = dv.getUint16(off + 2, false);
      if (segLen < 2 || off + 2 + segLen > len) break;
      if (marker === 0xE1 && segLen >= 8) {
        var isExif = dv.getUint32(off + 4, false) === 0x45786966 && dv.getUint16(off + 8, false) === 0x0000;
        if (isExif) {
          parseTiff(dv, off + 10, off + 2 + segLen, res);
          res.hasExif = true;
          break;
        }
      }
      off += 2 + segLen;
    }
    return res;
  }

  function parseTiff(dv, tiff, end, res) {
    if (tiff + 8 > end) return;
    var bo = dv.getUint16(tiff, false);
    var little = bo === 0x4949;
    if (!little && bo !== 0x4D4D) return;
    function u16(o) { return dv.getUint16(o, little); }
    function u32(o) { return dv.getUint32(o, little); }
    if (u16(tiff + 2) !== 0x002A) return;

    var TYPES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    function readIfd(offset) {
      if (offset < tiff || offset + 2 > end) return null;
      var n = u16(offset);
      if (n > 512) return null;
      var out = {};
      for (var i = 0; i < n; i++) {
        var e = offset + 2 + i * 12;
        if (e + 12 > end) break;
        out[u16(e)] = { type: u16(e + 2), count: u32(e + 4), entry: e };
      }
      return out;
    }
    function valueOffset(en) {
      var size = (TYPES[en.type] || 1) * en.count;
      if (size <= 4) return en.entry + 8;
      return tiff + u32(en.entry + 8);
    }
    function readAscii(en) {
      if (!en) return '';
      var o = valueOffset(en);
      if (o < tiff || o >= end) return '';
      var s = '';
      for (var i = 0; i < en.count && o + i < end; i++) {
        var ch = dv.getUint8(o + i);
        if (ch === 0) break;
        s += String.fromCharCode(ch);
      }
      return s.replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, '').trim();
    }
    function readShort(en) {
      if (!en) return 0;
      if (en.type === 3) return u16(valueOffset(en));
      if (en.type === 4) return u32(valueOffset(en));
      return 0;
    }
    function readRational(en, idx) {
      if (!en) return 0;
      var o = valueOffset(en) + idx * 8;
      if (o + 8 > end) return 0;
      var num = u32(o), den = u32(o + 4);
      return den ? num / den : 0;
    }

    var ifd0 = readIfd(tiff + u32(tiff + 4));
    if (!ifd0) return;
    res.make = readAscii(ifd0[0x010F]);
    res.model = readAscii(ifd0[0x0110]);
    res.software = readAscii(ifd0[0x0131]);
    res.dateTime = readAscii(ifd0[0x0132]);
    res.orientation = readShort(ifd0[0x0112]);

    var exifPtr = ifd0[0x8769] ? u32(ifd0[0x8769].entry + 8) : 0;
    if (exifPtr) {
      var exifIfd = readIfd(tiff + exifPtr);
      if (exifIfd) {
        res.dateTimeOriginal = readAscii(exifIfd[0x9003]);
        res.lens = readAscii(exifIfd[0xA434]);
      }
    }

    var gpsPtr = ifd0[0x8825] ? u32(ifd0[0x8825].entry + 8) : 0;
    if (gpsPtr) {
      var g = readIfd(tiff + gpsPtr);
      if (g && g[0x0002] && g[0x0004]) {
        var latRef = (readAscii(g[0x0001]) || 'N').toUpperCase().charAt(0);
        var lonRef = (readAscii(g[0x0003]) || 'E').toUpperCase().charAt(0);
        var lat = readRational(g[0x0002], 0) + readRational(g[0x0002], 1) / 60 + readRational(g[0x0002], 2) / 3600;
        var lon = readRational(g[0x0004], 0) + readRational(g[0x0004], 1) / 60 + readRational(g[0x0004], 2) / 3600;
        if (isFinite(lat) && isFinite(lon) && (lat !== 0 || lon !== 0)) {
          res.gps = {
            lat: latRef === 'S' ? -lat : lat,
            lon: lonRef === 'W' ? -lon : lon,
            latRef: latRef,
            lonRef: lonRef
          };
          res.hasGps = true;
        }
      }
    }
  }

  function addExifItem(k, v) {
    var li = document.createElement('li');
    var ks = document.createElement('span');
    ks.className = 'k';
    ks.textContent = k;
    var vs = document.createElement('span');
    vs.className = 'v';
    vs.textContent = v;
    li.appendChild(ks);
    li.appendChild(vs);
    $('exif-list').appendChild(li);
  }

  function renderExifUI(exif, info, isSample) {
    var badge = $('exif-badge');
    var list = $('exif-list');
    list.innerHTML = '';
    badge.classList.remove('has-exif', 'no-exif');

    if (isSample) {
      badge.classList.add('no-exif');
      badge.textContent = 'EXIF 없음 — 직접 그린 가상 샘플';
      addExifItem('GPS 위치', '없음');
      return;
    }
    if (exif && exif.hasExif) {
      badge.classList.add('has-exif');
      badge.textContent = exif.hasGps
        ? 'EXIF·GPS 위치정보 발견 — 저장 시 자동 삭제'
        : 'EXIF 메타데이터 발견 — 저장 시 자동 삭제';
      var maker = [exif.make, exif.model].filter(Boolean).join(' ');
      addExifItem('촬영 기기', maker || '기록 없음');
      var dt = exif.dateTimeOriginal || exif.dateTime;
      if (dt) addExifItem('촬영 시각', dt);
      if (exif.software) addExifItem('편집 프로그램', exif.software);
      if (exif.lens) addExifItem('렌즈', exif.lens);
      if (exif.gps) {
        addExifItem('GPS 위치', exif.gps.lat.toFixed(6) + ', ' + exif.gps.lon.toFixed(6));
      } else {
        addExifItem('GPS 위치', '없음');
      }
      return;
    }
    badge.classList.add('no-exif');
    badge.textContent = 'EXIF 없음 — 저장 시 메타데이터 자동 제거';
    addExifItem('EXIF / GPS', '발견되지 않음');
  }

  /* ───────────────────────── 소스 세팅 ───────────────────────── */
  function setSource(srcCanvas, info, exif, isSample) {
    var nw = info.naturalW || srcCanvas.width;
    var nh = info.naturalH || srcCanvas.height;

    // srcCanvas는 이미 MAX_SIDE 이하로 맞춰져 들어옴
    W = srcCanvas.width;
    H = srcCanvas.height;

    origCanvas = document.createElement('canvas');
    origCanvas.width = W;
    origCanvas.height = H;
    origCanvas.getContext('2d').drawImage(srcCanvas, 0, 0);

    workCanvas = document.createElement('canvas');
    workCanvas.width = W;
    workCanvas.height = H;

    var canvas = $('canvas');
    canvas.width = W;
    canvas.height = H;

    masks = [];
    history = [];
    drag = null;
    compareOn = false;
    fileInfo = { name: info.name, size: info.size || 0, type: info.type || '', label: info.label || '' };

    $('editor-section').hidden = false;
    $('export-section').hidden = false;
    document.body.classList.add('has-image');
    $('dz-loaded').hidden = false;
    document.querySelector('.dz-idle').hidden = true;
    $('dz-loaded-name').textContent = info.name;

    $('file-name').textContent = info.name;
    $('info-type').textContent = info.label || '—';
    $('info-dims').textContent = nw + ' × ' + nh + ' px';
    $('info-size').textContent = formatBytes(info.size || 0);
    var scaled = (W !== nw || H !== nh);
    $('canvas-meta').textContent = nw + ' × ' + nh + ' px' + (scaled ? ' · 작업 ' + W + ' × ' + H + ' px' : '');

    renderExifUI(exif, info, isSample);
    setCompareUI();
    updateOutName('png');
    renderComposite();
    updateMaskUI();
    fitCanvasSize();
    paintDisplay();
  }

  /* ───────────────────────── 가리기 렌더링 ───────────────────────── */
  function applyMask(ctx, m) {
    var x = Math.round(m.x * W);
    var y = Math.round(m.y * H);
    var w = Math.round(m.w * W);
    var h = Math.round(m.h * H);
    var xw = Math.min(w, W - x);
    var hh = Math.min(h, H - y);
    if (xw < 1 || hh < 1) return;

    if (m.style === 'mosaic') {
      // 블록마다 픽셀을 직접 평균 내어 진짜 모자이크(픽셀화)를 만듭니다.
      // (drawImage 축소는 큰 비율에서 일부 픽셀만 샘플링해 얼룩이 남을 수 있어 사용하지 않음)
      var bs = Math.max(2, Math.round(m.strength));
      var imgData = ctx.getImageData(x, y, xw, hh);
      var data = imgData.data;
      ctx.save();
      for (var by = 0; by < hh; by += bs) {
        var bh2 = Math.min(bs, hh - by);
        for (var bx = 0; bx < xw; bx += bs) {
          var bw2 = Math.min(bs, xw - bx);
          var sr = 0, sg = 0, sb = 0, cnt = 0;
          for (var yy = 0; yy < bh2; yy++) {
            var rowOff = ((by + yy) * xw + bx) * 4;
            for (var xx = 0; xx < bw2; xx++) {
              var idx = rowOff + xx * 4;
              sr += data[idx];
              sg += data[idx + 1];
              sb += data[idx + 2];
              cnt++;
            }
          }
          ctx.fillStyle = 'rgb(' + Math.round(sr / cnt) + ',' + Math.round(sg / cnt) + ',' + Math.round(sb / cnt) + ')';
          ctx.fillRect(x + bx, y + by, bw2, bh2);
        }
      }
      ctx.restore();
      return;
    }

    if (m.style === 'blur') {
      var rad = Math.max(1, Number(m.strength) || 1);
      var pad = Math.ceil(rad * 2) + 2;
      var sx = Math.max(0, x - pad);
      var sy = Math.max(0, y - pad);
      var ex = Math.min(W, x + xw + pad);
      var ey = Math.min(H, y + hh + pad);
      var sw = ex - sx;
      var sh = ey - sy;
      var tb = document.createElement('canvas');
      tb.width = sw;
      tb.height = sh;
      var tc = tb.getContext('2d');
      if ('filter' in tc) {
        tc.filter = 'blur(' + rad + 'px)';
        tc.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      } else {
        // 필터 미지원 브라우저: 축소 후 확대(부드럽게)로 흐림 대체
        var f = Math.max(2, Math.round(rad / 2));
        var lw = Math.max(1, Math.ceil(sw / f));
        var lh = Math.max(1, Math.ceil(sh / f));
        var low = document.createElement('canvas');
        low.width = lw;
        low.height = lh;
        var lctx = low.getContext('2d');
        lctx.imageSmoothingEnabled = true;
        lctx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, lw, lh);
        tc.imageSmoothingEnabled = true;
        tc.drawImage(low, 0, 0, lw, lh, 0, 0, sw, sh);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, xw, hh);
      ctx.clip();
      ctx.drawImage(tb, x - sx, y - sy, xw, hh, x, y, xw, hh);
      ctx.restore();
      return;
    }

    if (m.style === 'black') {
      var a = Math.min(1, Math.max(0.5, (Number(m.strength) || 100) / 100));
      ctx.save();
      ctx.fillStyle = 'rgba(12, 14, 20, ' + a + ')';
      ctx.fillRect(x, y, xw, hh);
      ctx.restore();
      return;
    }

    if (m.style === 'sticker') {
      drawSticker(ctx, x, y, xw, hh, Number(m.strength) || 22);
    }
  }

  function drawSticker(ctx, x, y, w, h, fs) {
    var r = Math.min(12, w / 6, h / 6);
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.035);
    ctx.strokeStyle = '#0f766e';
    ctx.stroke();

    var text = '개인정보 가림';
    var size = Math.max(8, fs);
    var maxW = w * 0.86;
    ctx.font = '800 ' + size + 'px ' + FONT_STACK;
    var tw = ctx.measureText(text).width;
    if (tw > maxW) {
      size = Math.max(7, size * maxW / tw);
      ctx.font = '800 ' + size + 'px ' + FONT_STACK;
    }
    ctx.fillStyle = '#0f1b2d';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + size * 0.04);
    ctx.restore();
  }

  function renderComposite() {
    if (!origCanvas || !workCanvas) return;
    var ctx = workCanvas.getContext('2d', { willReadFrequently: true });
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(origCanvas, 0, 0);
    ctx.restore();
    for (var i = 0; i < masks.length; i++) applyMask(ctx, masks[i]);
  }

  function paintDisplay() {
    var canvas = $('canvas');
    if (!canvas || !origCanvas || !workCanvas) return;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(compareOn ? origCanvas : workCanvas, 0, 0);
    if (!compareOn && drag) {
      var rect = dragRectNorm();
      if (rect) {
        var x = rect.x * W;
        var y = rect.y * H;
        var w = rect.w * W;
        var h = rect.h * H;
        ctx.save();
        ctx.fillStyle = 'rgba(20, 184, 166, 0.22)';
        ctx.fillRect(x, y, w, h);
        ctx.lineWidth = Math.max(2, Math.max(W, H) / 480);
        ctx.strokeStyle = '#14b8a6';
        ctx.setLineDash([Math.max(6, W / 150), Math.max(4, W / 240)]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
    }
  }

  /* ───────────────────────── 캔버스 크기 맞춤 ───────────────────────── */
  function fitCanvasSize() {
    var canvas = $('canvas');
    var stage = $('canvas-stage');
    if (!canvas || !stage || !W || !H) return;
    var cs = getComputedStyle(stage);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var availW = Math.max(100, stage.clientWidth - padX);
    var narrow = window.matchMedia('(max-width: 980px)').matches;
    var maxH = narrow
      ? Math.min(window.innerHeight * 0.58, 520)
      : Math.min(window.innerHeight * 0.72, 720);
    maxH = Math.max(160, maxH - padY);
    var ratio = W / H;
    var dw = availW;
    var dh = dw / ratio;
    if (dh > maxH) {
      dh = maxH;
      dw = dh * ratio;
    }
    dw = Math.max(1, Math.floor(dw));
    dh = Math.max(1, Math.floor(dh));
    canvas.style.width = dw + 'px';
    canvas.style.height = dh + 'px';
    displayW = dw;
    displayH = dh;
  }

  /* ───────────────────────── 영역/히스토리 ───────────────────────── */
  function pushHistory() {
    history.push(masks.map(function (m) {
      return { x: m.x, y: m.y, w: m.w, h: m.h, style: m.style, strength: m.strength };
    }));
    if (history.length > 200) history.shift();
  }

  function restoreSnapshot(snap) {
    masks = snap.map(function (m) {
      return { x: m.x, y: m.y, w: m.w, h: m.h, style: m.style, strength: m.strength };
    });
  }

  function undo() {
    if (!history.length) return;
    restoreSnapshot(history.pop());
    renderComposite();
    updateMaskUI();
    paintDisplay();
  }

  function deleteLast() {
    if (!masks.length) return;
    pushHistory();
    masks.pop();
    renderComposite();
    updateMaskUI();
    paintDisplay();
  }

  function clearAll() {
    if (!masks.length) return;
    pushHistory();
    masks = [];
    renderComposite();
    updateMaskUI();
    paintDisplay();
  }

  function deleteMaskAt(i) {
    if (i < 0 || i >= masks.length) return;
    pushHistory();
    masks.splice(i, 1);
    renderComposite();
    updateMaskUI();
    paintDisplay();
  }

  function updateStageHint() {
    var el = $('stage-hint');
    if (!el) return;
    if (compareOn) {
      el.hidden = false;
      el.textContent = '원본 사진을 보고 있어요 — 버튼을 다시 누르면 편집본이 보여요';
    } else if (masks.length === 0) {
      el.hidden = false;
      el.textContent = '드래그해서 가릴 영역을 지정하세요';
    } else {
      el.hidden = true;
    }
  }

  function updateMaskUI() {
    $('stat-masks').textContent = String(masks.length);
    $('btn-undo').disabled = history.length === 0;
    $('btn-delete-last').disabled = masks.length === 0;
    $('btn-clear').disabled = masks.length === 0;
    $('mask-empty').hidden = masks.length > 0;
    updateStageHint();

    var list = $('mask-list');
    list.innerHTML = '';
    for (var i = 0; i < masks.length; i++) {
      var m = masks[i];
      var meta = STYLES[m.style];
      var li = document.createElement('li');
      var idx = document.createElement('span');
      idx.className = 'mask-idx';
      idx.textContent = String(i + 1);
      var name = document.createElement('span');
      name.className = 'mask-name';
      name.textContent = meta.name + ' ' + m.strength + meta.unit;
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'mask-del';
      del.dataset.idx = String(i);
      del.setAttribute('aria-label', (i + 1) + '번 영역 삭제');
      del.textContent = '✕';
      li.appendChild(idx);
      li.appendChild(name);
      li.appendChild(del);
      list.appendChild(li);
    }
  }

  /* ───────────────────────── 포인터 드래그 ───────────────────────── */
  function canvasPos(ev) {
    var r = $('canvas').getBoundingClientRect();
    var nx = (ev.clientX - r.left) / r.width;
    var ny = (ev.clientY - r.top) / r.height;
    return {
      x: Math.min(1, Math.max(0, nx)),
      y: Math.min(1, Math.max(0, ny))
    };
  }

  function dragRectNorm() {
    if (!drag) return null;
    var x = Math.min(drag.x0, drag.x1);
    var y = Math.min(drag.y0, drag.y1);
    var w = Math.abs(drag.x1 - drag.x0);
    var h = Math.abs(drag.y1 - drag.y0);
    if (w * displayW < 8 || h * displayH < 8) return null;
    return { x: x, y: y, w: w, h: h };
  }

  function onPointerDown(ev) {
    if (!origCanvas || compareOn || drag) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.preventDefault();
    var p = canvasPos(ev);
    drag = { id: ev.pointerId, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    try { $('canvas').setPointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    paintDisplay();
  }

  function onPointerMove(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    ev.preventDefault();
    var p = canvasPos(ev);
    drag.x1 = p.x;
    drag.y1 = p.y;
    paintDisplay();
  }

  function finishDrag(ev, cancelled) {
    if (!drag || ev.pointerId !== drag.id) return;
    ev.preventDefault();
    var rect = null;
    if (!cancelled) {
      var p = canvasPos(ev);
      drag.x1 = p.x;
      drag.y1 = p.y;
      rect = dragRectNorm();
    }
    drag = null;
    try { $('canvas').releasePointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    if (rect) {
      pushHistory();
      masks.push({
        x: rect.x, y: rect.y, w: rect.w, h: rect.h,
        style: activeStyle,
        strength: strengthByStyle[activeStyle]
      });
      renderComposite();
      updateMaskUI();
    }
    paintDisplay();
  }

  /* ───────────────────────── 스타일/강도 UI ───────────────────────── */
  function setActiveStyle(style) {
    if (!STYLES[style]) return;
    activeStyle = style;
    var btns = document.querySelectorAll('.style-btn');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.style === style;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    updateStrengthUI();
  }

  function updateStrengthUI() {
    var meta = STYLES[activeStyle];
    var s = $('strength');
    s.min = String(meta.min);
    s.max = String(meta.max);
    s.step = String(meta.step);
    s.value = String(strengthByStyle[activeStyle]);
    $('strength-label').textContent = meta.label;
    $('strength-value').textContent = strengthByStyle[activeStyle] + meta.unit;
    $('strength-help').textContent = meta.help;
  }

  function onStrengthInput() {
    var s = $('strength');
    var v = Number(s.value);
    if (!isFinite(v)) return;
    strengthByStyle[activeStyle] = v;
    $('strength-value').textContent = v + STYLES[activeStyle].unit;
  }

  /* ───────────────────────── 비교 토글 ───────────────────────── */
  function setCompareUI() {
    var b = $('btn-compare');
    b.setAttribute('aria-pressed', compareOn ? 'true' : 'false');
    b.textContent = compareOn ? '편집본 보기' : '원본과 비교';
    $('canvas-stage').classList.toggle('is-compare', compareOn);
    updateStageHint();
  }

  function toggleCompare() {
    if (!origCanvas) return;
    compareOn = !compareOn;
    if (compareOn) drag = null;
    setCompareUI();
    paintDisplay();
  }

  /* ───────────────────────── 내보내기 ───────────────────────── */
  function baseName(name) {
    var n = String(name || 'photo').split(/[\\/]/).pop();
    var i = n.lastIndexOf('.');
    var b = i > 0 ? n.slice(0, i) : n;
    return b || 'photo';
  }

  function outNameFor(fmt) {
    return baseName(fileInfo.name) + '_safe.' + fmt;
  }

  function updateOutName(fmt) {
    if (!fileInfo.name) return;
    $('out-name').textContent = outNameFor(fmt);
  }

  function exportImage(fmt) {
    if (!origCanvas || !workCanvas || !MIME[fmt]) return;
    updateOutName(fmt);
    hideError();
    var c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    var ctx = c.getContext('2d');
    if (fmt === 'jpg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.drawImage(workCanvas, 0, 0);
    var q = Math.min(1, Math.max(0.5, quality / 100));
    c.toBlob(function (blob) {
      if (!blob) {
        showError('저장 파일을 만들지 못했어요. 다른 형식으로 다시 시도해 주세요.');
        return;
      }
      if (blob.type !== MIME[fmt]) {
        showError('이 브라우저는 ' + fmt.toUpperCase() + ' 저장을 지원하지 않아요. PNG나 JPG로 저장해 주세요.');
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = outNameFor(fmt);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    }, MIME[fmt], fmt === 'png' ? undefined : q);
  }

  /* ───────────────────────── 이벤트 연결 ───────────────────────── */
  function bind() {
    var fileInput = $('file-input');
    var dropzone = $('dropzone');

    function openPicker() { fileInput.click(); }

    $('btn-pick').addEventListener('click', openPicker);
    dropzone.addEventListener('click', openPicker);
    dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPicker();
      }
    });

    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (f) loadFile(f);
      fileInput.value = '';
    });

    $('btn-sample').addEventListener('click', loadSample);

    // 페이지 어디에든 사진을 끌어다 놓으면 불러오기
    var dragDepth = 0;
    document.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      dropzone.classList.add('is-dragover');
    });
    document.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropzone.classList.remove('is-dragover');
    });
    document.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      dropzone.classList.remove('is-dragover');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) loadFile(files[0]);
    });

    function hasFiles(e) {
      var dt = e.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (var i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') return true;
        }
      }
      return false;
    }

    // 스타일 버튼
    var styleBtns = document.querySelectorAll('.style-btn');
    for (var i = 0; i < styleBtns.length; i++) {
      styleBtns[i].addEventListener('click', function () {
        setActiveStyle(this.dataset.style);
      });
    }

    $('strength').addEventListener('input', onStrengthInput);

    $('btn-undo').addEventListener('click', undo);
    $('btn-delete-last').addEventListener('click', deleteLast);
    $('btn-clear').addEventListener('click', clearAll);
    $('btn-compare').addEventListener('click', toggleCompare);

    $('mask-list').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.mask-del') : null;
      if (!btn) return;
      deleteMaskAt(Number(btn.dataset.idx));
    });

    // 품질 슬라이더
    $('quality').addEventListener('input', function () {
      quality = Number(this.value) || 92;
      $('quality-value').textContent = String(quality);
    });

    // 다운로드 버튼
    var dlBtns = document.querySelectorAll('[data-format]');
    for (var j = 0; j < dlBtns.length; j++) {
      (function (btn) {
        var fmt = btn.dataset.format;
        btn.addEventListener('mouseenter', function () { updateOutName(fmt); });
        btn.addEventListener('focus', function () { updateOutName(fmt); });
        btn.addEventListener('click', function () { exportImage(fmt); });
      })(dlBtns[j]);
    }

    // 캔버스 포인터 이벤트 (마우스·터치·펜 공통)
    var canvas = $('canvas');
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', function (e) { finishDrag(e, false); });
    canvas.addEventListener('pointercancel', function (e) { finishDrag(e, true); });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    // 키보드
    document.addEventListener('keydown', function (e) {
      if (!$('editor-section').hidden && e.key === 'Escape' && drag) {
        drag = null;
        paintDisplay();
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        if (!$('editor-section').hidden && history.length) {
          var tag = (e.target && e.target.tagName) || '';
          if (tag === 'INPUT' && e.target.type !== 'range') return;
          e.preventDefault();
          undo();
        }
      }
    });

    // 리사이즈
    var raf = 0;
    window.addEventListener('resize', function () {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        raf = 0;
        fitCanvasSize();
      });
    });
  }

  /* ───────────────────────── 시작 ───────────────────────── */
  bind();
  setActiveStyle('mosaic');
  updateMaskUI();
})();
