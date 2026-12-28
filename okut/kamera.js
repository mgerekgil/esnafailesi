// Telefon kamerasıyla barkod okuma (internetsiz, ortak dosya — havuz/parcalar/satis-kasa/web/kamera.js ile birebir).
// CANLI (2.25.0): sayfa güvenli adresten (https, ör. firmaadi.esnafailesi.com.tr; ya da localhost) açıldıysa kamera açık kalır,
// barkod çerçeveye girince fotoğrafsız okunur: tarayıcının yerleşik BarcodeDetector'ı (Android Chrome) varsa o, yoksa
// vendor/zxing.min.js (iPhone dahil). Okununca kısa ses + titreşim, numara kutuya yazılır.
// FOTOĞRAF YOLU (yedek): şifresiz (http) yerel ağ / Tailscale adresinde tarayıcı canlı kamerayı açmaz, izin verilmezse ya da
// kamera açılamazsa eski yol: kamera fotoğraf çeker → okuyucu numarayı kutuya yazar. Canlı ekranda "Fotoğrafla oku" da var.
// OKUTMA SAYFASI (28.12): Wi-Fi adresinde (http; "QR ile giriş", "Telefon ve tablet" kareleri) telefon canlı kamerayı hiçbir sayfaya açmaz. Düğme esnafailesi.com.tr/okut
// sayfasını yeni sekmede açar; orada aynı canlı ekran (Fotoğraf çek + Işık) çalışır, okunan numaralar postMessage ile buraya döner ve sekme kapanır. Oturum / kayıt bilgisi gitmez.
// İnternet yoksa ya da sayfa açılamazsa fotoğraf ekranı gelir. Sayfanın kaynağı: havuz/parcalar/satis-kasa/okut/.
// Kutu yanına düğme: <input data-kamera> (sonradan açılan pencerelerdeki kutular da kendiliğinden bağlanır).
// data-kamera="enter" ise okununca Enter'a basılmış gibi davranır (satış, mal alışı, sayım kutuları).
// İZİN BİR KEZ (23.12): izni hatırlamayan telefonda (iPhone) düğme fotoğraf ekranını açar (kameraFoto): izin hiç sorulmaz, art arda ürün okutulur; isteyen "Canlı kamera"ya geçer.
// data-kamera-liste: okunanlar önce "Okutulanlar" listesine gelir (okutulan.js), onaylanınca satılır.
// data-kamera-surekli: canlı kamera okuduktan sonra kapanmaz, sıradaki ürünü bekler (Bitti ile kapanır; program pencere açarsa kapanır).
(function () {
  const dokunmatik = () => matchMedia("(pointer:coarse)").matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

  function okuyucu() {
    const Z = window.ZXing; if (!Z) return null;
    const hints = new Map();
    const F = Z.BarcodeFormat;
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.CODABAR, F.QR_CODE, F.DATA_MATRIX]);
    const r = new Z.MultiFormatReader(); r.setHints(hints);
    return r;
  }

  function resim(file) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error("Fotoğraf açılamadı")); };
      img.src = url;
    });
  }

  // AYNI ANDA BİRDEN ÇOK BARKOD (23.12): bulunan barkodun solu, sağı, üstü ve altı da ayrı ayrı taranır. Eskiden yalnız ilk bulunan alınıyordu.
  // Döner [{kod, bicim, ux}] (ux: resmin ortasına uzaklık; tek ürünlük kutuda ortadaki seçilir). bitis: performance.now() sınırı.
  function hepsiniBul(okur, c, derin, bitis) {
    const Z = window.ZXing, L = [], g = document.createElement("canvas"), gx = g.getContext("2d", {willReadFrequently: true});
    const sira = [[0, 0, c.width, c.height, 0]];
    while (sira.length && (performance.now() < bitis || !L.length && sira[0][4] === 0)) {
      const [x, y, w, h, k] = sira.shift(); let r;
      g.width = w; g.height = h; gx.drawImage(c, x, y, w, h, 0, 0, w, h);
      try { r = okur.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(g)))); } catch (e) { okur.reset(); continue; }
      const n = (r.getResultPoints() || []).filter(Boolean), X = n.map(q => q.getX()), Y = n.map(q => q.getY());
      if (!X.length) { X.push(w / 2); Y.push(h / 2); }
      const x1 = Math.max(0, Math.min(...X)), x2 = Math.min(w, Math.max(...X)), y1 = Math.max(0, Math.min(...Y)), y2 = Math.min(h, Math.max(...Y)), kod = r.getText();
      if (!L.some(q => q.kod === kod)) L.push({kod, bicim: Z.BarcodeFormat[r.getBarcodeFormat()], ux: Math.hypot(x + (x1 + x2) / 2 - c.width / 2, y + (y1 + y2) / 2 - c.height / 2)});
      if (k >= derin) continue;
      const pay = Math.round((x2 - x1) * .12);
      for (const [a, b, e, f] of [[0, 0, w, y1 - pay], [0, y2 + pay, w, h - y2 - pay], [0, 0, x1 - 2, h], [x2 + 2, 0, w - x2 - 2, h]])
        if (e > 90 && f > 24) sira.push([Math.round(x + a), Math.round(y + b), Math.floor(e), Math.floor(f), k + 1]);
    }
    return L;
  }

  const bekle = () => new Promise(r => setTimeout(r));   // ekrana nefes aldır (eski telefonda donmasın)
  const SURE = 8000;                                      // okuma en fazla ~8 sn sürer, sonra "okunamadı"

  // Fotoğrafı birkaç boyutta ve dönük hâlde dener (telefon fotoğrafı büyük, barkod küçük olabilir; yan çekilmiş olabilir).
  // 2.22.1: küçük boyut önce (hızlı); her denemeden önce ekran yenilenir; süre dolunca ya da iş iptal edilince durur.
  // hepsi: true ise resimdeki bütün barkodlar [kod, …] döner (art arda okutulan kutular), değilse ortaya en yakın olan.
  async function coz(img, iptal, hepsi) {
    const Z = window.ZXing, r = okuyucu(); if (!r) throw new Error("Barkod okuyucu yüklenemedi");
    const c = document.createElement("canvas"), x = c.getContext("2d", {willReadFrequently: true});
    const uzun = Math.max(img.naturalWidth, img.naturalHeight), t0 = Date.now(), L = [];
    for (const boy of [900, 1400, 2200]) {
      const o = Math.min(1, boy / uzun), w = Math.round(img.naturalWidth * o), h = Math.round(img.naturalHeight * o);
      for (const don of [0, 90]) {
        await bekle();
        if ((iptal && iptal()) || Date.now() - t0 > SURE) return L.length ? L.map(q => q.kod) : null;
        c.width = don ? h : w; c.height = don ? w : h;
        x.save(); if (don) { x.translate(h, 0); x.rotate(Math.PI / 2); }
        x.drawImage(img, 0, 0, w, h); x.restore();
        for (const b of hepsiniBul(r, c, hepsi ? 4 : 1, performance.now() + (hepsi ? 1500 : 500))) if (!L.some(q => q.kod === b.kod)) L.push(b);
        if (L.length && (!hepsi || boy > 900)) return hepsi ? L.map(q => q.kod) : L.sort((a, b) => a.ux - b.ux)[0].kod;          // çoklu: küçük kalan barkodlar için bir büyük boy daha
      }
    }
    return L.length ? L.map(q => q.kod) : null;
  }

  // Kamerayı açar; {kod, durum} döndürür. durum: "okundu" | "okunamadi" | "iptal".
  // 2.22.1: iPhone'da (özellikle ana ekrana eklenmiş modda) kamera / seçici kapanınca gizli kutunun "change" olayı gelmeyebiliyordu;
  // söz hiç bitmiyor, düğme hep ⏳ kalıyordu. Artık:
  //  - "change" ya da "cancel" gelirse ona göre biter;
  //  - pencereye dönülünce (focus / visibilitychange) 1 sn beklenir, change gelmediyse kutudaki dosya ELLE okunur: varsa işlenir, yoksa iptal;
  //  - en fazla 60 sn sonra her durumda biter; okuma (fotoğrafı açma + çözme) ayrıca en fazla ~12 sn sürer.
  // Söz her durumda BİR KEZ biter. Yeni okuma başlarsa öncekisi iptal sayılır.
  // Geç gelen fotoğraf (söz bittikten sonra gelen change) gec() verilmişse yine işlenir.
  const UST_SINIR = 60000;
  let oncekiniBitir = null;
  function oku(gec, basladi, hepsi) {
    if (oncekiniBitir) oncekiniBitir();
    let bitti = false, iptalOldu = false, isleniyor = false, sayac = 0, ust = 0, cevap;
    const soz = new Promise(ok => { cevap = ok; });
    const inp = document.createElement("input");
    const dinleme = () => { clearTimeout(sayac); clearTimeout(ust); window.removeEventListener("focus", donus); document.removeEventListener("visibilitychange", donus); };
    const bitir = sonuc => {
      if (bitti) return; bitti = true;
      dinleme();
      if (oncekiniBitir === iptalEt) oncekiniBitir = null;
      if (isleniyor || sonuc.durum !== "iptal") inp.remove();
      else setTimeout(() => inp.remove(), UST_SINIR);   // geç gelen fotoğraf için kutu bir süre kalır
      cevap(sonuc);
    };
    const iptalEt = () => { iptalOldu = true; bitir({kod: null, durum: "iptal"}); };
    const isle = async f => {
      if (isleniyor) return; isleniyor = true;
      const gecKaldi = bitti;
      if (gecKaldi && (iptalOldu || !gec)) return inp.remove();
      dinleme(); if (basladi) basladi();
      let kod = null;
      try {
        kod = await Promise.race([
          (async () => coz(await resim(f), () => iptalOldu || Date.now() - t0 > SURE, hepsi))(),
          new Promise(r => setTimeout(() => r(null), SURE + 4000)),
        ]);
      } catch (e) { kod = null; }
      const sonuc = {kod, durum: kod ? "okundu" : "okunamadi"};
      if (gecKaldi) { inp.remove(); if (!iptalOldu) gec(sonuc); } else bitir(sonuc);
    };
    let t0 = Date.now();
    const dosya = () => inp.files && inp.files[0];
    const donus = () => {
      if (document.visibilityState === "hidden") return;
      clearTimeout(sayac);
      sayac = setTimeout(() => { if (bitti || isleniyor) return; const f = dosya(); if (f) { t0 = Date.now(); isle(f); } else bitir({kod: null, durum: "iptal"}); }, 1000);
    };
    oncekiniBitir = iptalEt;
    inp.type = "file"; inp.accept = "image/*"; inp.setAttribute("capture", "environment"); inp.style.display = "none";
    document.body.appendChild(inp);
    inp.addEventListener("cancel", () => { if (!isleniyor) bitir({kod: null, durum: "iptal"}); });
    inp.addEventListener("change", () => { const f = dosya(); if (f) { t0 = Date.now(); isle(f); } else if (!bitti) bitir({kod: null, durum: "iptal"}); });
    ust = setTimeout(() => { if (!isleniyor) bitir({kod: null, durum: "iptal"}); }, UST_SINIR);
    inp.click();
    setTimeout(() => { if (!bitti && !isleniyor) { window.addEventListener("focus", donus); document.addEventListener("visibilitychange", donus); } }, 300);
    return soz;
  }

  // ------------------------------------------------------------------ CANLI KAMERA
  const SIMGE = {
    barkod: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 7v10"/><path d="M12 7v10"/><path d="M17 7v10"/></svg>',
    bekle: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>',
    foto: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>',
    isik: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z"/><path d="M6 6h12"/><path d="M12 12v2"/></svg>',
    uyari: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
    tamam: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    klavye: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/></svg>',
  };
  const canliOlur = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const BD_BICIM = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar", "qr_code", "data_matrix"];
  const KONTROLLU = /^(EAN_13|EAN_8|UPC_A|UPC_E|ean_13|ean_8|upc_a|upc_e|QR_CODE|qr_code|DATA_MATRIX|data_matrix)$/;   // sağlama haneli / hatasız: tek okuma yeter
  let bdHazir = null;                                       // BarcodeDetector sözü (bir kez kurulur)
  function bdKur() {
    if (bdHazir) return bdHazir;
    bdHazir = (async () => {
      if (!("BarcodeDetector" in window)) return null;
      try {
        const var_ = await window.BarcodeDetector.getSupportedFormats();
        const b = BD_BICIM.filter(f => var_.includes(f)); if (!b.length) return null;
        return new window.BarcodeDetector({formats: b});
      } catch (e) { return null; }
    })();
    return bdHazir;
  }
  let ses = null;
  function bip() {
    try {
      ses = ses || new (window.AudioContext || window.webkitAudioContext)();
      const o = ses.createOscillator(), g = ses.createGain();
      o.frequency.value = 1900; g.gain.value = 0.12; o.connect(g); g.connect(ses.destination);
      o.start(); o.stop(ses.currentTime + 0.08);
    } catch (e) { /* ses yoksa sessiz */ }
    if (navigator.vibrate) navigator.vibrate(60);
  }
  let kmCss = false;
  function stil() {
    if (kmCss) return; kmCss = true;
    const st = document.createElement("style");
    st.textContent = `
#kmOv{position:fixed;inset:0;z-index:99990;background:#15120d;display:flex;flex-direction:column;font-family:'Segoe UI',Arial,sans-serif;color:#fff}
#kmOv .km-ust{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#2d261b;font-weight:700;font-size:16px}
#kmOv .km-ust span{flex:1;min-width:0}
#kmOv .km-alan{position:relative;flex:1;min-height:0;overflow:hidden;background:#000}
#kmOv video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#kmOv .km-cer{position:absolute;left:8%;right:8%;top:32%;height:36%;border:3px solid rgba(255,255,255,.95);border-radius:14px;box-shadow:0 0 0 2000px rgba(0,0,0,.45)}
#kmOv .km-cer i{position:absolute;left:6%;right:6%;top:50%;height:2px;background:#ef4444;box-shadow:0 0 8px #ef4444}
#kmOv .km-cer.ok{border-color:#22c55e}
#kmOv .km-not{position:absolute;left:0;right:0;top:calc(68% + 14px);text-align:center;font-size:14px;color:#efe7d8;padding:0 16px}
#kmOv .km-son{position:absolute;left:12px;right:12px;top:12px;display:none;gap:6px;justify-items:center}
#kmFo .km-son{display:none;gap:6px;width:100%;max-width:420px;margin-top:6px}
.km-sat{display:flex;align-items:center;gap:8px;box-sizing:border-box;max-width:100%;background:#16a34a;color:#fff;border-radius:12px;padding:7px 13px;font-weight:700;font-size:15px;text-align:left}
.km-sat.hata{background:#b91c1c}.km-sat svg{flex:none}.km-sat span{min-width:0;overflow-wrap:anywhere}
#kmOv .km-alt{display:flex;flex-wrap:wrap;gap:10px;padding:12px 14px calc(12px + env(safe-area-inset-bottom));background:#2d261b}
#kmOv .km-alt button{flex:1 1 calc(50% - 5px);min-width:0;display:flex;align-items:center;justify-content:center;gap:8px;min-height:46px;border-radius:11px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;font:inherit;font-weight:700;font-size:15px;cursor:pointer}
#kmOv .km-alt button.km-bitti{background:#e8a317;border-color:#e8a317;color:#15120d}
#kmOv .km-alt button.km-isik.on{background:#fff;color:#2d261b}
#kmFo{position:fixed;inset:0;z-index:99990;background:#15120d;display:flex;flex-direction:column;font-family:'Segoe UI',Arial,sans-serif;color:#fff}
#kmFo .km-ust{display:flex;align-items:center;gap:10px;padding:calc(12px + env(safe-area-inset-top,0px)) 14px 12px;background:#2d261b;font-weight:700;font-size:16px}
#kmFo .km-orta{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:20px;text-align:center}
#kmFo .km-hal{display:grid;place-items:center;width:84px;height:84px;border-radius:50%;background:rgba(255,255,255,.12)}
#kmFo .km-hal svg{width:40px;height:40px}
#kmFo[data-hal=ok] .km-hal{background:#16a34a}#kmFo[data-hal=yok] .km-hal{background:#b45309}
#kmFo[data-hal=bekle] .km-hal svg{animation:kmDon 1s linear infinite}
#kmFo .km-orta b{font-size:20px;overflow-wrap:anywhere}#kmFo .km-orta small{font-size:15px;line-height:1.45;color:#d6ccba;max-width:340px}
#kmFo .km-alt{display:grid;gap:10px;grid-template-columns:1fr 1fr;padding:12px 14px calc(12px + env(safe-area-inset-bottom,0px));background:#2d261b}
#kmFo .km-alt button{display:flex;align-items:center;justify-content:center;gap:8px;min-height:50px;margin:0;border-radius:11px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;font:inherit;font-weight:700;font-size:15px;cursor:pointer}
#kmFo .km-alt .km-cek{grid-column:1/-1;min-height:62px;font-size:18px;background:#e8a317;border-color:#e8a317;color:#15120d}
#kmFo .km-alt small{grid-column:1/-1;text-align:center;font-size:13px;line-height:1.4;color:#d6ccba}
.kameraBtn svg{display:block;margin:auto}
.kameraBtn.km-don svg{animation:kmDon 1s linear infinite}
@keyframes kmDon{to{transform:rotate(360deg)}}`;
    document.head.appendChild(st);
  }

  // OKUNANLAR (23.12): okutma ekranında ürünün adı / "Ürün bulunamadı" görünür. Programın kendi yazdığı cevap (bildirim, barkod kutusunun mesaj satırı) okunur;
  // program okutma ekranını bilmez, ona özel ek gerekmez. Cevap yazmayan kutuda numara "okundu" diye kalır.
  const urunAdi = kod => { try { const u = ((S.menu && S.menu.products) || S.products || []).find(q => q.barcode === kod); return u ? u.name : ""; } catch (e) { return ""; } };
  const CEVAP = "#toast,.toast,.scanmsg,[id$=Msg],.dkUy,[data-kamera-mesaj]";
  function okunanlar(kutu, haber) {                          // haber(o): satırın cevabı belli olunca (okutma sayfasına bildirilir)
    const L = [], son = new Map(); let sayi = 0;
    const ciz = () => { kutu.style.display = L.length ? "grid" : "none"; kutu.replaceChildren(...L.slice(-4).map(o => { const e = document.createElement("div"); e.className = "km-sat" + (o.hata ? " hata" : o.yazi ? "" : " bekle"); e.innerHTML = o.hata ? SIMGE.uyari : SIMGE.tamam;
      const t = document.createElement("span"); t.textContent = `${o.no}. ${o.yazi || o.kod}`; e.appendChild(t); return e; })); };
    const goz = new MutationObserver(ms => {
      const el = new Set(); ms.forEach(m => { const e = (m.target.nodeType === 1 ? m.target : m.target.parentElement); const c = e && e.closest(CEVAP); if (c && !kutu.contains(c)) el.add(c); });
      for (const c of el) {
        const o = L.find(q => !q.yazi); if (!o) return;
        const y = c.textContent.replace(/\s+/g, " ").trim(); if (!y || /^✖? ?Eklenemeyen/i.test(y)) continue;
        // aynı yazı hemen ardından yeniden değişirse (✔ işareti çizgi simgeye çevrilince) yeni cevap değildir
        const sade = y.replace(/^[✔✖✓\s]+/, ""), e = son.get(c), t = performance.now(); son.set(c, [sade, t]); if (e && e[0] === sade && t - e[1] < 400) continue;
        o.hata = /err|hata/.test(c.className) || /✖|bulunamadı|okunamadı/i.test(y);
        o.yazi = y.replace(/^[✔✖✓\s]+/, "").replace(/^Eklendi: /, "").replace(/ · eklenemeyen .*$/, "").replace(/\+ Ürün olarak ekle$/, "").trim().slice(0, 90); ciz(); if (haber) haber(o);
      }
    });
    goz.observe(document.body, {childList: true, subtree: true, characterData: true});
    return {ekle: kod => { L.push({no: ++sayi, kod}); ciz(); }, bitir: () => goz.disconnect(), sayi: () => sayi,
      // cevap yazmayan kutu: program kodu kutudan aldıysa ürünün adı (listede varsa), almadıysa ürün yok demektir
      cevapsiz: (kod, alindi) => { const o = L.find(q => !q.yazi && q.kod === kod); if (!o) return; if (!alindi) { o.hata = true; o.yazi = "Ürün bulunamadı: " + kod; } else o.yazi = urunAdi(kod); ciz(); if (haber && o.yazi) haber(o); },
      // okutma sayfası: cevap sırayla değil NUMARASIYLA yazılır (28.12: kayıtsız barkod cevapsız kalınca adlar bir sıra kayıyordu)
      cevap: (no, kod, yazi, hata) => { const o = L.find(q => q.kod === kod && (no ? q.no === no : !q.yazi)); if (o) { o.yazi = String(yazi).slice(0, 90); o.hata = !!hata; ciz(); if (haber) haber(o); } }};
  }

  // Canlı kamerayı açar. kodGeldi(kod) her okumada çağrılır; surekli değilse ilk okumada kapanır.
  // Döner: {durum: "acildi"} ya da {durum: "yok", neden} (o zaman fotoğraf yoluna geçilir). elleYolu verilirse canlı ekranda "Elle yaz" düğmesi çıkar.
  const olcum = window.kameraOlcum = {acilis: 0, okumalar: [], yol: "", get izinIstek() { return kameraAkis.sayac.izinIstek; }};
  let acik = null;
  // ---- KAMERA AKIŞI (23.12): barkod, plaka ve yaka kartı aynı akışı kullanır. Bu blok kamera.js ve plakaoku.js'te BİREBİR aynıdır (test_kamera_akis); değişirse ikisi birden değişir.
  // 26.12 (Murat, gerçek iPhone): ekran kapanınca kamera da KAPANIR. Önce izin yeniden sorulmasın diye kapalı (enabled=false) bekletiliyordu; iPhone bunu "kayıt sürüyor" sayıp saati kırmızı
  // yapıyor, dokununca "Kamera kaydı durdurulsun mu?" diyordu. İzin sorusu geri gelmez: Safari verilen izni kamera durduktan sonra da bir süre (yeni sürümlerde 10 dk) düğmeyle açılışta hatırlar;
  // Android Chrome izni zaten saklar. Hiç sorulmaması telefonun kendi ayarıdır (Ayarlar → Safari → Kamera → İzin Ver).
  // Okut'a basınca her telefonda doğrudan canlı kamera açılır; fotoğraf seçici kendiliğinden açılmaz. http adreste canlı kamera yoktur: fotoğraf yolu.
  window.kameraAkis = window.kameraAkis || (() => {
    const sayac = {izinIstek: 0};
    const IPHONE = /Apple/.test(navigator.vendor || "") && "ontouchstart" in window;
    let son = null, sordu = false;
    const dur = a => { if (a) a.getTracks().forEach(t => t.stop()); if (a === son) son = null; };
    async function al() {
      dur(son); sayac.izinIstek++;
      const t0 = performance.now();
      try { return son = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: "environment"}, width: {ideal: 1920}, height: {ideal: 1080}}}); }
      catch (e) { if (e && e.name === "NotAllowedError") sordu = true; throw e; }
      finally { if (performance.now() - t0 > 1500) sordu = true; }          // soru penceresi açıldıysa kişi yanıtlayana kadar beklenir
    }
    window.addEventListener("pagehide", () => dur(son));
    // Işık (flaş), 26.12: barkod ve plaka ekranı aynı düğmeyi kullanır. Telefon desteği kamera başladıktan biraz sonra bildirebilir: üç kez bakılır. Desteklemeyen cihazda düğme görünmez.
    const isik = (a, d) => {
      const t = a.getVideoTracks()[0]; let acik = false;
      const yaz = async on => { try { await t.applyConstraints({...(t.getConstraints ? t.getConstraints() : {}), advanced: [{torch: on}]}); acik = on; d.classList.toggle("on", on); d.setAttribute("aria-pressed", String(on)); } catch (e) { /* telefon ışığı açamadı */ } };
      const bak = () => { try { if (t.getCapabilities && t.getCapabilities().torch) d.hidden = false; } catch (e) { /* yok */ } };
      bak(); setTimeout(bak, 500); setTimeout(bak, 1500); d.onclick = () => yaz(!acik);
      return () => { if (acik) yaz(false); };
    };
    // iPhone izin yardımı, 26.12: ana ekrandaki program her açılışta izin sorar; telefonda bir kez Kamera → İzin Ver yapılınca sorulmaz (Murat gerçek iPhone'da denedi).
    // Yalnız izin sorulan iPhone / iPad'de kamera ekranının altında düğme çıkar; "Yaptım" denince bir daha görünmez.
    const yardimPencere = () => {
      if (document.getElementById("kmYrd")) return;
      const d = document.createElement("div"), ok = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
      const adim = [["Ayarlar", "Telefonun Ayarlar uygulamasını açın"], ["Uygulamalar", "En alta inin (yoksa bu adımı geçin)"], ["Safari", "Listeden Safari'ye dokunun"], ["Kamera", "Aşağıda, web sitesi ayarlarında"], ["İzin Ver", "Bunu seçin, bitti"]];
      d.id = "kmYrd"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Kamera izni bir daha sorulmasın");
      d.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:var(--rk-perde);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box";
      d.innerHTML = `<div style="background:var(--rk-kart);color:var(--rk-yazi);border-radius:18px;padding:18px;width:100%;max-width:400px;max-height:100%;overflow:auto;box-sizing:border-box;font-size:15px;line-height:1.35">
<b style="display:block;font-size:18px">Kamera izni bir daha sorulmasın</b><div style="margin:4px 0 12px">Bu ayarı iPhone'unuzda bir kez yapmanız yeterli:</div>
${adim.map(([a, b], i) => `<div style="display:flex;align-items:center;gap:12px;padding:9px 12px;margin-top:6px;border:1px solid var(--rk-dolgu);border-radius:12px"><b style="flex:none;width:26px;height:26px;border-radius:50%;background:var(--rk-dolgu);color:var(--rk-dolgu-yazi);display:grid;place-items:center;font-size:14px">${i + 1}</b><span style="flex:1;min-width:0"><b style="display:block">${a}</b><span style="font-size:13px">${b}</span></span>${i < 4 ? ok : ""}</div>`).join("")}
<div style="font-size:13px;margin:12px 0">Bu ayar Safari'de açılan bütün siteler için geçerlidir. Geri almak için aynı yerden Sor'u seçin.</div>
<div style="display:flex;gap:10px;position:sticky;bottom:-18px;background:var(--rk-kart);padding:8px 0 18px;margin-bottom:-18px"><button type="button" data-y="0" style="flex:1;min-height:48px;margin:0;border-radius:12px;border:1px solid var(--rk-dolgu);background:var(--rk-kart);color:var(--rk-yazi);font:inherit;font-weight:700">Sonra</button><button type="button" data-y="1" style="flex:1;min-height:48px;margin:0;border-radius:12px;border:0;background:var(--rk-dolgu);color:var(--rk-dolgu-yazi);font:inherit;font-weight:700">Yaptım</button></div></div>`;
      d.addEventListener("click", e => { const b = e.target.closest("[data-y]"); if (!b) return; if (b.dataset.y === "1") { try { localStorage.setItem("km_izin_yardim", "1"); } catch (x) { /* yok */ } document.querySelectorAll(".km-yrd").forEach(x => x.remove()); } d.remove(); });
      document.body.appendChild(d);
    };
    const yardim = alan => {
      let yapti = false; try { yapti = !!localStorage.getItem("km_izin_yardim"); } catch (e) { /* yok */ }
      if (!IPHONE || !sordu || yapti || !alan || alan.querySelector(".km-yrd")) return;
      const b = document.createElement("button"); b.type = "button"; b.className = "km-yrd"; b.textContent = "Kamera izni bir daha sorulmasın";
      b.style.cssText = "position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:2;width:max-content;max-width:92%;min-height:42px;padding:0 16px;margin:0;border:0;border-radius:21px;background:var(--rk-dolgu);color:var(--rk-dolgu-yazi);font:inherit;font-weight:700;font-size:14px";
      b.onclick = yardimPencere; alan.appendChild(b);
    };
    return {al, dur, beklet: dur, isik, yardim, sayac};   // beklet: eski ad (Şantiye qrgc.js dal kopyası çağırır)
  })();
  // ---- KAMERA AKIŞI SONU
  let zxHazir = null;                                        // canlı ZXing okuyucusu bir kez kurulur
  // 2.29.1: kamera bir pencerenin (mal alışı, sayım, etiket) içinden açıldıysa o pencere "program soru sordu" sayılmaz
  const pencereImza = () => { const m = document.querySelector(".modal:not(.hidden),#modal:not(.hidden),dialog[open],.perde");
    if (!m) return ""; const t = m.querySelector("h3,h2,.baslik"); return (m.id || m.className) + "|" + (t ? t.textContent : ""); };
  // Program soru sorduysa (seçenek, miktar penceresi) okutma ekranı kapanır. Birlikte okunan barkodlar sırayla yazıldığı için pencere geç de açılabilir:
  // ekran açık kaldıkça bakılır (bir kez bakınca ikinci üründe açılan pencere okutma ekranının altında kalıyordu). Kapanışta durdurulur.
  const pencereBekcisi = kapat => { const ilk = pencereImza(), z = setInterval(() => { const m = pencereImza(); if (m && m !== ilk) kapat(); }, 200); return () => clearInterval(z); };
  async function canli(kodGeldi, surekli, fotoYolu, elleYolu) {
    if (acik) acik.kapat();
    if (!canliOlur()) return {durum: "yok", neden: "guvensiz"};
    stil();
    try { ses = ses || new (window.AudioContext || window.webkitAudioContext)(); ses.resume(); } catch (e) { /* ses yok */ }   // iPhone: ses dokunuş anında açılmalı
    const t0 = performance.now();
    let akis;
    try {
      bdKur();                                                    // okuyucu kamera açılırken hazırlanır (sıra beklemez)
      akis = await kameraAkis.al();
    } catch (e) { return {durum: "yok", neden: e && e.name === "NotAllowedError" ? "izin" : "kamera"}; }
    const ov = document.createElement("div"); ov.id = "kmOv"; ov.setAttribute("role", "dialog");
    ov.innerHTML = `<div class="km-ust">${SIMGE.barkod}<span>Barkodu çerçeveye tutun</span></div>
<div class="km-alan"><video playsinline muted autoplay></video><div class="km-cer"><i></i></div><div class="km-son"></div>
<div class="km-not">${surekli ? "Okununca ses gelir; ürünleri sırayla ya da birlikte gösterin. Bitince Bitti'ye basın." : "Okununca ses gelir ve numara kutuya yazılır."}</div></div>
<div class="km-alt"><button type="button" class="km-foto">${SIMGE.foto}Fotoğraf çek</button>${elleYolu ? `<button type="button" class="km-elle">${SIMGE.klavye}Elle yaz</button>` : ""}<button type="button" class="km-isik" hidden>${SIMGE.isik}Işık</button><button type="button" class="km-bitti">${SIMGE.tamam}Bitti</button></div>`;
    document.body.appendChild(ov);
    const video = ov.querySelector("video"), cer = ov.querySelector(".km-cer"), son = ov.querySelector(".km-son");
    video.srcObject = akis;
    let kapandi = false, coklu = 0;
    const adaylar = new Map(), gorulen = new Map(), liste = okunanlar(son);
    const iz = akis.getVideoTracks()[0];
    const isikKapat = kameraAkis.isik(akis, ov.querySelector(".km-isik"));
    kameraAkis.yardim(ov.querySelector(".km-alan"));
    const kapat = () => {
      if (kapandi) return; kapandi = true; liste.bitir(); bekciDur();
      isikKapat();
      kameraAkis.dur(akis);
      ov.remove();
      document.removeEventListener("visibilitychange", gizlen);
      if (acik && acik.kapat === kapat) acik = null;
    };
    const gizlen = () => { if (document.visibilityState === "hidden") kapat(); };
    document.addEventListener("visibilitychange", gizlen);
    const bekciDur = pencereBekcisi(kapat);
    acik = {kapat, liste};
    ov.querySelector(".km-bitti").onclick = () => kapat();
    ov.querySelector(".km-foto").onclick = () => { kapat(); fotoYolu(); };   // fotoğraf için kamera uygulaması açılır: akış bırakılır
    if (elleYolu) ov.querySelector(".km-elle").onclick = () => { kapat(); elleYolu(); };
    try {   // sürekli netleme
      const yet = iz.getCapabilities ? iz.getCapabilities() : {};
      if (yet.focusMode && yet.focusMode.includes("continuous")) iz.applyConstraints({advanced: [{focusMode: "continuous"}]}).catch(() => {});
    } catch (e) { /* yok */ }
    try { await video.play(); } catch (e) { /* autoplay: muted olduğu için genelde gerekmez */ }
    await new Promise(r => { if (video.readyState >= 2) r(); else video.addEventListener("loadeddata", r, {once: true}); setTimeout(r, 3000); });
    olcum.acilis = Math.round(performance.now() - t0);
    const bd = await bdKur();
    const zx = bd ? null : (zxHazir = zxHazir || okuyucuHizli());
    olcum.yol = bd ? "BarcodeDetector" : (zx ? "ZXing" : "yok");
    if (!bd && !zx) { kapat(); return {durum: "yok", neden: "okuyucu"}; }
    const c = document.createElement("canvas"), x = c.getContext("2d", {willReadFrequently: true});
    let tara0 = performance.now(), kare = 0;
    // Bir karedeki bütün barkodlar. Aynı barkod çerçevede durdukça bir kez sayılır; çıkıp (0,7 sn görünmeyip) yeniden gelirse yeni adet.
    // Birden çok barkod birlikte görünürken biri birkaç karede kaçabilir: o sırada 2 sn aranır, aynı ürün iki kez yazılmasın.
    const kareler = l => {
      const simdi = performance.now(), yeni = [];
      if (new Set(l.map(b => b.kod)).size > 1) coklu = simdi;
      if (!surekli && l.length > 1) l = [l.sort((a, b) => a.ux - b.ux)[0]];
      for (const {kod, bicim} of l) {
        const g = gorulen.get(kod);
        if (g !== undefined && simdi - g < (simdi - coklu < 2000 ? 2000 : 700)) { gorulen.set(kod, simdi); continue; }
        if (!KONTROLLU.test(bicim || "") && !(simdi - adaylar.get(kod) < 1500)) { adaylar.set(kod, simdi); continue; }          // sağlaması olmayan biçim: iki ayrı karede aynı okunmalı
        adaylar.delete(kod);
        gorulen.set(kod, simdi); if (!yeni.includes(kod)) yeni.push(kod);
      }
      if (!yeni.length) return;
      yeni.forEach(kod => olcum.okumalar.push({kod, ms: Math.round(simdi - tara0), kare, yol: olcum.yol}));
      bip(); cer.classList.add("ok"); setTimeout(() => cer.classList.remove("ok"), 350);
      if (!surekli) { kapat(); return kodGeldi(yeni[0]); }
      yeni.forEach(kod => { liste.ekle(kod); kodGeldi(kod); });
      tara0 = performance.now() + 300;
    };
    const dongu = async () => {
      if (kapandi) return;
      if (video.readyState >= 2 && video.videoWidth) {
        kare++;
        try {
          if (bd) {
            const l = await bd.detect(video);
            const W = video.videoWidth, H = video.videoHeight, ew = video.clientWidth || W, eh = video.clientHeight || H, o = Math.max(ew / W, eh / H);
            kareler((l || []).map(b => { const k = b.boundingBox; return {kod: b.rawValue, bicim: b.format, dx: k ? Math.abs(k.x + k.width / 2 - W / 2) : 0, dy: k ? Math.abs(k.y + k.height / 2 - H / 2) : 0}; })
              .filter(b => b.dx * o <= ew / 2 && b.dy * o <= eh / 2).map(b => ({...b, ux: Math.hypot(b.dx, b.dy)})));          // ekranda görünmeyen kenardaki barkod okunmaz
          } else {
            // çerçevenin gördüğü bant (ekranda object-fit:cover) kırpılır, en çok 960 px'e küçültülür: küçük resim = hızlı okuma
            const vw = video.videoWidth, vh = video.videoHeight, ew = video.clientWidth || vw, eh = video.clientHeight || vh;
            const o = Math.max(ew / vw, eh / vh), gx = (vw * o - ew) / 2, gy = (vh * o - eh) / 2;
            const cr = cer.getBoundingClientRect(), ar = video.getBoundingClientRect();
            let sx = (cr.left - ar.left + gx) / o, sy = (cr.top - ar.top + gy) / o, sw = cr.width / o, sh = cr.height / o;
            if (!(sw > 40 && sh > 20) || kare % 2 === 1) { sx = 0; sy = 0; sw = vw; sh = vh; }   // ilk kare ve iki karede bir bütün görüntü (barkod çerçeveden büyük / dışında)
            else { sx = Math.max(0, sx - sw * 0.06); sw = Math.min(vw - sx, sw * 1.12); sy = Math.max(0, sy - sh * 0.1); sh = Math.min(vh - sy, sh * 1.2); }
            const k = Math.min(1, 960 / sw); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
            x.drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
            const l = hepsiniBul(zx, c, surekli ? 3 : 1, performance.now() + 120); if (l.length) kareler(l);
          }
        } catch (e) { /* bu karede okunamadı */ }
      }
      if (!kapandi) (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => dongu()) : setTimeout(dongu, 40));
    };
    dongu();
    return {durum: "acildi"};
  }
  // canlı okuma için: TRY_HARDER yok (her kare hızlı), aynı biçim listesi
  function okuyucuHizli() {
    const Z = window.ZXing; if (!Z) return null;
    const hints = new Map(), F = Z.BarcodeFormat;
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.CODABAR, F.QR_CODE, F.DATA_MATRIX]);
    const r = new Z.MultiFormatReader(); r.setHints(hints); return r;
  }
  window.kameraCanli = canli;
  window.kameraCevap = (no, kod, yazi, hata) => { if (acik && acik.liste) acik.liste.cevap(no, kod, yazi, hata); };

  // FOTOĞRAFLA OKUTMA EKRANI (23.12; 26.12'den beri yalnız kullanıcı "Fotoğraf çek"e basınca ya da canlı kamera açılmayınca): dokununca telefonun kendi kamerası açılır, site izni gerekmez.
  // kodGeldi(kod) her okumada; surekli: ekran açık kalır, "Sıradaki ürün" ile devam edilir. canliAc verilirse "Canlı kamera", elle verilirse "Elle yaz" düğmesi çıkar.
  // Dokunma olayının içinden çağrılmalı; hemen === false ise kamera kendiliğinden açılmaz (dokunma hakkı bitmiş olabilir), ekrandaki düğmeye basılır.
  function fotoEkrani(kodGeldi, {surekli, canliAc, elle, hemen, konu, not} = {}) {
    if (acik) acik.kapat();
    stil();
    try { ses = ses || new (window.AudioContext || window.webkitAudioContext)(); ses.resume(); } catch (e) { /* ses yok */ }
    const ad = konu || "Barkod", ov = document.createElement("div"); ov.id = "kmFo"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", ad + " okut");
    ov.innerHTML = `<div class="km-ust">${SIMGE.barkod}<span>${ad} okut</span></div>
<div class="km-orta" aria-live="polite"><div class="km-hal"></div><b></b><small></small><div class="km-son"></div></div>
<div class="km-alt"><button type="button" class="km-cek"></button>${canliAc ? `<button type="button" class="km-canli">${SIMGE.barkod}Canlı kamera</button>` : ""}${elle ? `<button type="button" class="km-elle">${SIMGE.klavye}Elle yaz</button>` : ""}<button type="button" class="km-kapat"${(canliAc ? 1 : 0) + (elle ? 1 : 0) === 1 ? "" : ' style="grid-column:1/-1"'}>${SIMGE.tamam}${surekli ? "Bitti" : "Kapat"}</button>${canliAc ? "<small>Canlı kamera izin sorabilir. Fotoğraf çekerken izin gerekmez.</small>" : ""}</div>`;
    let kapandi = false, sira = 0;
    const kapat = () => { if (kapandi) return; kapandi = true; sira++; liste.bitir(); bekciDur(); ov.remove(); window.removeEventListener("hashchange", kapat); if (acik && acik.kapat === kapat) acik = null; };
    const liste = okunanlar(ov.querySelector(".km-son")), bekciDur = pencereBekcisi(kapat);
    const hal = (k, bas, alt, dugme) => { ov.dataset.hal = k; ov.querySelector(".km-hal").innerHTML = k === "ok" ? SIMGE.tamam : k === "bekle" ? SIMGE.bekle : SIMGE.foto;
      ov.querySelector(".km-orta b").textContent = bas; ov.querySelector(".km-orta small").textContent = alt; ov.querySelector(".km-cek").innerHTML = SIMGE.foto + (dugme || "Fotoğraf çek"); };
    const basta = () => hal("hazir", ad + " fotoğrafını çekin", "Yakından, düz ve net çekin; kendiliğinden okunur.");
    const sonuc = s => {
      if (kapandi) return;
      if (s.durum === "iptal") { if (ov.dataset.hal === "bekle") basta(); return; }
      if (!s.kod) return hal("yok", ad + " okunamadı", "Biraz daha yakından, düz ve net çekin.", "Yeniden çek");
      bip(); const kodlar = [].concat(s.kod);
      if (!surekli) { kapat(); return kodGeldi(kodlar[0]); }
      kodlar.forEach(k => { liste.ekle(k); kodGeldi(k); });
      hal("ok", `${liste.sayi()} barkod okundu`, "Devam etmek için sıradaki ürünü çekin. Birkaç ürünü aynı fotoğrafa da alabilirsiniz.", "Sıradaki ürün");
    };
    const cek = async () => { const ben = ++sira;
      const s = await oku(g => { if (ben === sira) sonuc(g); }, () => { if (ben === sira) hal("bekle", "Okunuyor…", "Birkaç saniye sürebilir"); }, surekli).catch(() => ({kod: null, durum: "okunamadi"}));
      if (ben === sira) sonuc(s); };
    basta(); if (not) ov.querySelector(".km-orta small").textContent = not;
    document.body.appendChild(ov); window.addEventListener("hashchange", kapat); acik = {kapat, liste};
    ov.querySelector(".km-cek").onclick = cek; ov.querySelector(".km-kapat").onclick = kapat;
    if (canliAc) ov.querySelector(".km-canli").onclick = () => { kapat(); canliAc(); };
    if (elle) ov.querySelector(".km-elle").onclick = () => { kapat(); elle(); };
    if (hemen !== false) cek();
  }
  window.kameraFoto = fotoEkrani;

  const OKUT = "https://esnafailesi.com.tr/okut/";
  let okutBirak = null;
  // Dokunma olayının içinden çağrılmalı. Açılamazsa false; açılıp bağlanamadan dönülürse olmadi() bir kez çağrılır.
  function okutSayfasi(kodGeldi, surekli, olmadi, bitince) {          // bitince: okutma listesi olan kutuda (data-kamera-liste) programa dönülünce
    if (okutBirak) okutBirak(true);
    if (navigator.onLine === false) return false;
    let w = null;
    try { w = window.open(OKUT + "?k=" + encodeURIComponent(location.origin) + (surekli ? "&s=1" : ""), "_blank"); } catch (e) { /* engellendi */ }
    if (!w) return false;
    const alinan = new Set(), kok = new URL(OKUT).origin; let hazir = false, saat = 0;
    // Programın cevabı (ürün adı / "Ürün bulunamadı") canlı ekrandakiyle aynı yerden okunur, satır numarasıyla okutma sayfasına gider; eklenemeyenler dönünce programda da söylenir.
    const yok = [], liste = okunanlar(document.createElement("div"), o => { if (o.hata) yok.push(o.kod); try { w.postMessage({esnafOkut: "ad", no: o.no, kod: o.kod, ad: o.yazi, hata: !!o.hata}, kok); } catch (e) { /* kapandı */ } });
    const benim = {kapat: () => birak(true), liste}; if (acik) acik.kapat(); acik = benim;
    const son = () => { liste.bitir(); if (acik === benim) acik = null; if (yok.length && !bitince && window.toast) toast("Eklenemeyen barkod: " + [...new Set(yok)].join(", "), true); };
    const birak = kapat => { clearTimeout(saat); setTimeout(son, !alinan.size ? 0 : bitince ? 400 : 900 + 450 * alinan.size); window.removeEventListener("message", mesaj); document.removeEventListener("visibilitychange", dondu); window.removeEventListener("focus", dondu);
      if (okutBirak === birak) okutBirak = null; if (kapat) try { w.close(); } catch (e) { /* kapandı */ } if (bitince && alinan.size) bitince(); };
    const al = (no, kod) => { kod = String(kod || "").trim(); if (!kod || kod.length > 200 || alinan.has(no)) return; alinan.add(no); liste.ekle(kod); kodGeldi(kod); };
    const mesaj = e => {
      const m = e.data; if (e.origin !== kok || e.source !== w || !m || !m.esnafOkut) return;
      hazir = true;
      if (m.esnafOkut === "kod") al(m.no, m.kod);
      if (m.esnafOkut === "bitti") { (m.kodlar || []).forEach((k, i) => al(i + 1, k)); birak(true); }          // arka plandayken kaçan olduysa tamamlanır
    };
    const dondu = () => { if (document.visibilityState === "hidden") return; clearTimeout(saat); saat = setTimeout(() => { if (!hazir && document.visibilityState !== "hidden" && okutBirak === birak) { birak(true); olmadi(); } else if (hazir && bitince && alinan.size && document.visibilityState !== "hidden" && okutBirak === birak) { if (w.closed) birak(false); bitince(); } }, 1200); };          // sekmeyi kendisi kapattı ya da programa elle döndü
    window.addEventListener("message", mesaj); okutBirak = birak;
    setTimeout(() => { if (okutBirak === birak) { document.addEventListener("visibilitychange", dondu); window.addEventListener("focus", dondu); } }, 800);
    return true;
  }

  // Eski kullanım için: okunan numarayı döndürür (okunamazsa / vazgeçilirse null). Düğme tıklamasının içinden çağrılmalı.
  window.kameraOku = () => oku().then(s => s.kod);

  window.kameraBagla = (el) => {
    if (!el || el.dataset.kameraOk || !dokunmatik()) return;
    el.dataset.kameraOk = "1";
    const b = document.createElement("button");
    b.type = "button"; b.className = "kameraBtn"; b.title = "Telefon kamerasıyla barkod okut"; b.innerHTML = SIMGE.barkod;
    const yaz = s => {
      if (!s || s.durum === "iptal") return;        // vazgeçti: sessizce eski hâline döner
      if (!s.kod) { if (window.toast) toast("Barkod okunamadı. Barkodu yakından, düz ve net çekin ya da numarayı elle yazın.", true); return; }
      el.value = s.kod; el.focus();
      el.dispatchEvent(new Event("input", {bubbles: true}));
      el.dispatchEvent(new Event("change", {bubbles: true}));
      if (el.dataset.kamera === "enter") el.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true}));
      if (!s.canli && navigator.vibrate) navigator.vibrate(60);   // canlıda bip() titretti
    };
    // Birlikte okunan barkodlar kutuya sırayla yazılır; program biri için pencere açtıysa (miktar, seçenek) o kapanınca sıradaki yazılır, hiçbiri kaybolmaz.
    let yazma = Promise.resolve(), sonYazma = 0;
    const sirayaKoy = kod => { const ilk = pencereImza(); yazma = yazma.then(async () => {
      const ara = 450 - (performance.now() - sonYazma); if (ara > 0) await new Promise(r => setTimeout(r, ara));
      for (let i = 0; i < 400 && pencereImza() && pencereImza() !== ilk && el.isConnected; i++) await new Promise(r => setTimeout(r, 300));
      if (!el.isConnected || !el.getClientRects().length) { if (window.toast) toast("Eklenemedi, yeniden okutun: " + kod, true); return; }
      sonYazma = performance.now(); yaz({kod, durum: "okundu", canli: true});
      if (el.dataset.kamera === "enter") setTimeout(() => { if (acik && acik.liste) acik.liste.cevapsiz(kod, el.value.trim() !== kod); }, 400);
    }).catch(() => {}); };
    b.onclick = async e => {
      e.preventDefault();
      // 26.12: güvenli adreste (https) her telefonda doğrudan canlı kamera açılır ve kendiliğinden okur; fotoğraf seçici kendiliğinden açılmaz.
      // Fotoğraf çek ve Elle yaz canlı ekranda yedek düğmedir. İzin verilmez ya da kamera açılmazsa uyarı + Fotoğraf çek + Elle yaz ekranı. http adreste canlı ekran okutma sayfasında açılır (28.12).
      const surekli = el.hasAttribute("data-kamera-surekli"), elle = () => el.focus();
      // OKUTULANLAR (28.12): kutuda data-kamera-liste varsa okunanlar satışa hemen yazılmaz; okutma bitince okutulan.js listesi açılır, onayla satışa alınır.
      const liste = el.dataset.kameraListe !== undefined && window.Okutulan && Okutulan.hazir() ? window.Okutulan : null;
      const okundu = liste ? kod => liste.oku(kod).then(r => { if (acik && acik.liste) acik.liste.cevap(0, kod, r.yazi, r.hata); }) : kod => sirayaKoy(kod);
      const izle = () => { if (!liste) return; let yok = 0; const z = setInterval(() => { if (acik) { yok = 0; return; } if (++yok > 2) { clearInterval(z); liste.goster(); } }, 120); };
      if (canliOlur()) {
        const notu = n => n === "izin" ? "Kamera izni verilmedi. Fotoğraf çekerek okutabilir ya da elle yazabilirsiniz. Canlı okuma için tarayıcı ayarlarından kamera iznini açın."
          : "Canlı kamera açılamadı. Fotoğraf çekerek okutabilir ya da elle yazabilirsiniz.";
        const fotoAc = (hemen, not) => { fotoEkrani(okundu, {surekli, hemen, not, elle, canliAc: async () => {
          const c = await canli(okundu, surekli, () => fotoAc(), elle);
          if (c.durum !== "acildi") fotoAc(false, notu(c.neden)); else izle();
        }}); izle(); };
        const r = await canli(okundu, surekli, () => fotoAc(), elle);
        if (r.durum === "acildi") return izle();
        return fotoAc(false, notu(r.neden));          // fotoğraf seçici açılmaz: kullanıcı Fotoğraf çek'e basarsa açılır
      }
      const fotoAc = (hemen, not) => { fotoEkrani(okundu, {surekli, hemen, not, elle, canliAc: sayfa}); izle(); };
      const sayfa = () => { if (!okutSayfasi(okundu, surekli, () => fotoAc(false, "Canlı okutma için telefonda internet olmalı. Fotoğraf çekerek okutabilir ya da elle yazabilirsiniz."), liste ? () => liste.goster() : null)) fotoAc(true); };
      sayfa();
    };
    const sar = document.createElement("span"); sar.className = "kameraSar";
    el.parentNode.insertBefore(sar, el); sar.appendChild(el); sar.appendChild(b);
  };

  const tara = kok => (kok.querySelectorAll ? kok.querySelectorAll("input[data-kamera]") : []).forEach(window.kameraBagla);
  const basla = () => {
    tara(document);
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches && n.matches("input[data-kamera]")) window.kameraBagla(n); tara(n); } })))
      .observe(document.body, {childList: true, subtree: true});
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", basla); else basla();
})();
