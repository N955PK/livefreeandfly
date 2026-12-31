// Only apply changes since the last successful sync. A stale offline list must
// neither resurrect a removed mountain nor overwrite another device's sort.
function mergeFavorites(base, local, remote) {
  const kept = base.filter(k => local.includes(k));
  const moved = local.filter(k => base.includes(k));
  const result = remote.filter(k => !base.includes(k) || local.includes(k));
  if (kept.some((k, i) => k !== moved[i])) {
    const ordered = moved.filter(k => result.includes(k));
    let i = 0;
    result.forEach((k, j) => { if (base.includes(k)) result[j] = ordered[i++]; });
  }
  return result.concat(local.filter(k => !base.includes(k) && !result.includes(k)));
}

// After the initial source choice, reconcile
// each setting independently, including the preferred area for each region.
function mergeSettings(base, local, remote) {
  const result = {...remote};
  for (const [k, v] of Object.entries(local)) {
    if (!(k in remote) || (base && v !== base[k])) result[k] = v;
  }
  return result;
}

function pairingCode(text, origin) {
  const prefix = origin + "/snow/#link=";
  const code = text.startsWith(prefix) ? text.slice(prefix.length) : "";
  return /^[a-f0-9]{16}$/.test(code) ? code : null;
}

if (typeof window === "undefined") module.exports = {mergeFavorites, mergeSettings, pairingCode};
else (() => {
  const key = "turbo-snow.link";
  const read = () => JSON.parse(remembered(key) || "null");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const input = $("linkInput"), status = $("linkStatus");
  const phone = matchMedia("(max-width: 720px)").matches || /iPhone|Android.+Mobile/.test(navigator.userAgent);
  if (phone) $("linkLocalName").textContent = "This phone";
  if (phone || pairingTicket) $("linkLocal").checked = true;
  const format = code => code.toUpperCase().match(/.{1,4}/g).join(" ");
  let busy = false, queued = false, ticket = "", timer;
  let manual = false;
  function display(message) {
    const state = read();
    const count = state?.count || 0;
    const summary = count > 1 ? "Linked on " + count + " devices" : state?.pending ? "Waiting for another device" :
      state ? "Only this device is linked" : "Sync favorites and settings";
    $("linkPage").classList.toggle("paired", count > 1 && !state.pending && !ticket);
    updateLinkDone();
    $("linkSummary").textContent = summary;
    status.textContent = message || (state ? summary : "");
    $("linkOffer").hidden = !ticket;
    const choosing = manual || !!input.value;
    $("linkCamera").hidden = !scan;
    $("linkScan").hidden = !!state || !!scan || choosing;
    $("linkCreate").hidden = !!ticket || !!scan || (!state && choosing);
    $("linkCreate").classList.toggle("primary", !phone || !!state);
    $("linkScan").classList.toggle("primary", phone);
    $("linkForm").hidden = !!state || !!scan;
    $("linkManual").hidden = choosing;
    input.hidden = !manual;
    $("linkJoin").hidden = $("linkReset").hidden = !choosing;
    $("linkConfirm").hidden = !input.value;
    $("linkLeave").hidden = !state;
    $("linkLeave").textContent = state?.pending ? "Cancel pairing" : "Unlink this device";
    for (const el of $("linkPage").querySelectorAll("button,input")) el.disabled = busy;
  }
  // A late permission reply must never reopen the camera after dismissal.
  const video = $("linkVideo");
  let scan = null;
  function stopScan(message) {
    if (!scan) return;
    clearTimeout(scan.timer);
    scan = null;
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    display(message);
  }
  async function startScan() {
    if (scan || busy || read()) return;
    if (!navigator.mediaDevices?.getUserMedia) return display("Camera unavailable. Check camera access and try again.");
    const session = scan = {};
    display("Point your camera at the Turbo Snow QR code.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:"environment"}, width:{ideal:1280}}, audio:false
      });
      if (scan !== session) return stream.getTracks().forEach(track => track.stop());
      video.srcObject = stream;
      stream.getVideoTracks()[0].onended = () => {
        if (scan === session) stopScan("Camera stopped. Try again.");
      };
      // jsQR 1.4.0 runs locally, including on Safari without BarcodeDetector.
      await Promise.all([video.play(), import("./vendor/jsqr/jsQR.js")]);
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", {willReadFrequently:true});
      canvas.width = canvas.height = 480;
      function frame() {
        if (scan !== session) return;
        try {
          const w = video.videoWidth, h = video.videoHeight, size = Math.min(w,h);
          if (size && video.readyState >= 2) {
            ctx.drawImage(video, (w-size)/2, (h-size)/2, size, size, 0,0,480,480);
            const qr = window.jsQR(ctx.getImageData(0,0,480,480).data,480,480,{inversionAttempts:"dontInvert"});
            if (qr) {
              const code = pairingCode(qr.data, location.origin);
              if (code) {
                input.value = format(code);
                $("linkLocal").checked = true;
                stopScan("Pairing code scanned");
                return;
              }
              status.textContent = "Scan the QR code from Turbo Snow’s Link devices screen.";
            }
          }
          session.timer = setTimeout(frame, 160);
        } catch { stopScan("Couldn’t read the camera. Try again."); }
      }
      frame();
    } catch (err) {
      if (scan === session) stopScan(err.name === "NotAllowedError" ?
        "Allow camera access for Turbo Snow, then try again." : "Couldn’t start the scanner. Try again.");
    }
  }
  $("linkScan").onclick = startScan;
  $("linkCancelScan").onclick = () => stopScan();
  $("linkReset").onclick = () => { manual = false; input.value = ""; display(); };
  $("guideBack").addEventListener("click", () => stopScan());
  $("settingsSheet").addEventListener("close", () => stopScan());
  addEventListener("pagehide", () => stopScan());
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopScan(); });
  $("linkManual").onclick = () => { manual = true; display(); input.focus(); };
  function offer(code) {
    ticket = code;
    $("linkTicket").textContent = format(code);
    $("linkQr").replaceChildren();
    if (!window.qrcode) return;
    const qr = qrcode(0, "M");
    qr.addData(location.origin + "/snow/#link=" + code);
    qr.make();
    $("linkQr").innerHTML = qr.createSvgTag(5);
  }
  async function rpc(action, device, args = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("https://lzbvkrqdrizgnwpbname.supabase.co/rest/v1/rpc/snow_sync", {
        method: "POST", signal: controller.signal, referrerPolicy: "no-referrer",
        headers: {"Content-Type":"application/json", apikey:"sb_publishable_AfcKk4cO5zTDNSsZThrRHA_kLq8YzYa"},
        body: JSON.stringify({action, device, ...args})
      });
      if (!response.ok) throw Error("Sync unavailable");
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  const allowed = {
    units:["us","metric"], clock:["12","24"], finger:["spin","pan"],
    labels:["on","off"], shields:["on","off"],
    accent:["blue","evergreen","violet","sunrise","teal","alpenglow"]
  };
  function settings(source = prefs) {
    const out = {};
    for (const [k, choices] of Object.entries(allowed)) if (choices.includes(source[k])) out[k] = source[k];
    for (const [id, area] of Object.entries(source.areas || {})) {
      if (areasOf(id) && (area === "all" || areaFor(id, area))) out["area_" + id] = area;
    }
    return out;
  }
  const equalSettings = (a,b) => Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => a[k] === b[k]);
  function applySettings(values, persist = true) {
    const before = settings();
    for (const [k, choices] of Object.entries(allowed)) if (choices.includes(values[k])) prefs[k] = values[k];
    for (const id of Object.keys(REGIONS)) {
      const area = values["area_" + id];
      if (area && (area === "all" || areaFor(id, area))) prefs.areas = {...prefs.areas, [id]:area};
    }
    if (equalSettings(before, settings())) return;
    if (persist) savePrefs();
    showPrefs();
    if (rendered && (before.units !== prefs.units || before.clock !== prefs.clock)) refreshUnits();
  }
  function apply(items) {
    if (same(items, favorites())) return;
    prefs.favorites = items;
    savePrefs();
    if (!rendered) return;
    if (region === FAVORITES && knownFavorites().length) {
      loadFavorites().then(() => { if (region === FAVORITES) redrawFavorites(); });
    } else redrawFavorites();
  }
  async function run(action = "read", code) {
    if (busy) { queued = true; return; }
    let state = read();
    if (action === "read" && (!state || document.hidden)) return;
    if (action === "join" && state) return;
    if (!navigator.onLine && action !== "read") return display("Connect to the internet and try again.");
    const initial = [...favorites()];
    let message;
    busy = true;
    display(action === "read" ? status.textContent : "Connecting…");
    try {
      if (!state) {
        if (!["join","invite"].includes(action)) return;
        const device = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,"0")).join("");
        // Persist before sending so a lost response can be recovered by reading.
        // An empty baseline marks every local preference as an edit. Keep
        // that intent across retries until the first versioned save succeeds.
        const useLocal = action === "join" && $("linkLocal").checked;
        state = {device, base:initial, settings:useLocal ? {} : settings(), pending:true};
        localStorage.setItem(key, JSON.stringify(state));
      }
      const {device} = state;
      let remote = await rpc(action, device, {code, ...(["join","invite"].includes(action) ? {items:initial, preferences:settings()} : {})});
      if (read()?.device !== device) return;
      if (remote.left || remote.error) {
        if (remote.error !== "limit" || !state.count) localStorage.removeItem(key);
        ticket = "";
        if (remote.error === "code") input.value = "";
        message = remote.left ? "Disconnected. Your favorites are still here." :
          remote.error === "code" ? "That code is invalid or expired. Try a new code." :
          remote.error === "limit" ? "Too many devices or pairing attempts. Try again later." : "Link expired. Your favorites are still here.";
        return;
      }
      if (action === "join") { manual = false; input.value = ""; }
      if (remote.code) offer(remote.code);
      if (!remote.active) ticket = "";
      // Compare and swap. A competing edit returns the new list for another merge.
      for (let attempt = 0; attempt < 4; attempt++) {
        const before = [...favorites()];
        const next = mergeFavorites(state.base, before, remote.items);
        const local = settings();
        const values = mergeSettings(state.settings, local, remote.settings);
        if (!same(next, remote.items) || !equalSettings(values, remote.settings)) {
          const reply = await rpc("save", device, {items:next, version:remote.version, preferences:values});
          if (read()?.device !== device) return;
          if (reply.error) { queued = true; return; }
          if (!reply.saved) { remote = reply; continue; }
        }
        const latest = mergeFavorites(before, favorites(), next);
        state = {device, base:next, settings:values, count:remote.count, pending:remote.pending};
        localStorage.setItem(key, JSON.stringify(state));
        applySettings(mergeSettings(local, settings(), values));
        apply(latest);
        if (!same(latest, next)) queued = true;
        return;
      }
      queued = true;
    } catch {
      message = !read() ? "Allow site storage to link devices." :
        action === "leave" ? "Couldn’t disconnect. Reconnect and try again." :
        "Sync paused. Changes are saved here. We’ll retry automatically.";
    } finally {
      busy = false;
      display(message);
      clearTimeout(timer);
      if (read()) timer = setTimeout(() => run(), queued ? 150 : ticket ? 3000 : 30000);
      queued = false;
    }
  }
  const refresh = () => run();
  window.snowLink = {refresh};
  $("linkCreate").onclick = () => run("invite");
  $("linkLeave").onclick = () => {
    if (read()?.pending || confirm("Unlink this device? Your favorites will stay on this device.")) run("leave");
  };
  input.oninput = () => display();
  $("linkForm").onsubmit = e => {
    e.preventDefault();
    const code = input.value.replace(/\s/g, "").toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(code)) return display("Enter the 16 characters from your other device.");
    run("join", code);
  };
  addEventListener("online", refresh);
  addEventListener("pageshow", e => { if (e.persisted) refresh(); });
  document.addEventListener("visibilitychange", refresh);
  addEventListener("storage", e => {
    if (e.key === key) {
      stopScan();
      ticket = "";
      display();
      clearTimeout(timer);
      if (read()) timer = setTimeout(refresh, 30000);
    }
    if (e.key === PREFS_KEY && e.newValue) {
      const saved = JSON.parse(e.newValue);
      applySettings(settings(saved), false);
      const items = saved.favorites;
      if (Array.isArray(items) && !same(items, favorites())) {
        prefs.favorites = items;
        if (rendered) redrawFavorites();
      }
    }
  });
  if (pairingTicket && !read()) {
    input.value = format(pairingTicket);
    markHeader();
    guidePage("link");
    $("settingsSheet").showModal();
  }
  display();
  refresh();
})();
