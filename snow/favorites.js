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

if (typeof window === "undefined") module.exports = {mergeFavorites, mergeSettings};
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
  function display(message) {
    const state = read();
    const count = state?.count || 0;
    const summary = count > 1 ? "Linked on " + count + " devices" : state?.pending ? "Waiting for another device" :
      state ? "Only this device is linked" : "Sync favorites and settings";
    $("linkSummary").textContent = summary;
    status.textContent = message || (state ? summary : "");
    $("linkOffer").hidden = !ticket;
    $("linkForm").hidden = !!state;
    $("linkCreate").hidden = !!ticket || (!state && !!input.value);
    $("linkConfirm").hidden = !input.value;
    $("linkLeave").hidden = !state;
    $("linkLeave").textContent = state?.pending ? "Cancel pairing" : "Unlink this device";
    for (const el of $("linkPage").querySelectorAll("button,input")) el.disabled = busy;
  }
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
        message = remote.left ? "Disconnected. Your favorites are still here." :
          remote.error === "code" ? "That code is invalid or expired. Try a new code." :
          remote.error === "limit" ? "Too many devices or pairing attempts. Try again later." : "Link expired. Your favorites are still here.";
        return;
      }
      if (action === "join") input.value = "";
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
