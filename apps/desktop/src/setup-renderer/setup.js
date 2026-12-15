(() => {
  const bridge = window.anviqSetup;
  document.documentElement.dataset.platform = bridge?.platform ?? "browser";
  const messages = bridge?.locale?.messages ?? {};

  /** Core's `translate`, which this plain page cannot import: English-keyed, `{name}` placeholders. */
  function t(message, values) {
    const template = Object.hasOwn(messages, message) ? messages[message] : message;
    if (!values) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  }

  /** The page is written in English; it switches to the app's language before it first paints. */
  function translatePage() {
    document.documentElement.lang = bridge?.locale?.lang ?? "en";
    document.documentElement.dir = bridge?.locale?.dir ?? "ltr";
    document.title = t(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text !== "") node.nodeValue = node.nodeValue.replace(text, () => t(text));
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(name);
        if (value !== null) element.setAttribute(name, t(value));
      }
    }
  }
  translatePage();

  const form = document.getElementById("setup");
  const serverUrl = document.getElementById("server-url");
  const serverHeaders = document.getElementById("server-headers");
  const serverHeadersSection = document.getElementById("server-headers-section");
  const status = document.getElementById("status");
  const checkButton = document.getElementById("check");
  const continueButton = document.getElementById("continue");
  const quitButton = document.getElementById("quit");

  /** Bumped on user edits and new async runs; a run left behind is stale. */
  let requestGeneration = 0;
  /** Generation of the check in flight; an edit retires it and releases its lock. */
  let activeCheck = 0;

  function setStatus(message, tone) {
    status.textContent = message;
    if (tone === undefined) status.removeAttribute("data-tone");
    else status.setAttribute("data-tone", tone);
  }

  function setBusy(busy) {
    checkButton.disabled = busy;
    continueButton.disabled = busy;
  }

  /** A save in flight cannot be cancelled, so the fields it commits must not change under it. */
  function lockChoice(locked) {
    serverUrl.disabled = locked;
    serverHeaders.disabled = locked;
  }

  /** One "Name: value" per line; null when a line has no name. The main process validates the rest. */
  function readHeaders() {
    const headers = {};
    for (const line of serverHeaders.value.split("\n")) {
      if (line.trim() === "") continue;
      const colon = line.indexOf(":");
      if (colon <= 0) return null;
      headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
    return headers;
  }

  async function save(url, headers) {
    const generation = ++requestGeneration;
    // Locking the address blurs it; a failed save hands focus back so Enter can retry.
    const focused = document.activeElement;
    setBusy(true);
    lockChoice(true);
    setStatus(t("Connecting…"));
    try {
      const saved = await bridge.save({
        mode: "existing",
        serverUrl: url,
        ...(headers ? { headers } : {}),
      });
      if (!saved.ok) setStatus(saved.error ?? t("Could not save that address."), "error");
    } catch {
      setStatus(t("Could not save that address. Try again."), "error");
    } finally {
      lockChoice(false);
      if (focused instanceof HTMLElement && document.activeElement === document.body)
        focused.focus();
      // A newer run may own the controls by now; only their owner unlocks them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  async function check() {
    const value = serverUrl.value;
    if (value.trim() === "") {
      setStatus(t("Enter a server address first."), "error");
      return null;
    }
    const headers = readHeaders();
    if (headers === null) {
      setStatus(t("Invalid custom headers"), "error");
      return null;
    }

    const generation = ++requestGeneration;
    activeCheck = generation;
    setBusy(true);
    setStatus(t("Checking…"));
    try {
      const result = await bridge.test(value, headers);
      // The address changed under the test, so its result speaks for nothing.
      if (generation !== requestGeneration) return result;
      if (result.ok) {
        serverUrl.value = result.url;
        setStatus(t("Anviq Agents answered at {url}.", { url: result.url }), "ok");
      } else {
        setStatus(result.error ?? t("Could not reach that address."), "error");
      }
      return result;
    } catch {
      if (generation === requestGeneration) {
        setStatus(t("Could not run the connection check. Try again."), "error");
      }
      return null;
    } finally {
      if (activeCheck === generation) activeCheck = 0;
      // Only the run that still owns the controls may unlock them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  function retireCheck() {
    // An edited address invalidates the pending check; retire it and hand the controls back so
    // its late result changes nothing.
    if (activeCheck === 0) return;
    requestGeneration++;
    activeCheck = 0;
    setStatus("");
    setBusy(false);
  }
  serverUrl.addEventListener("input", retireCheck);
  serverHeaders.addEventListener("input", retireCheck);

  checkButton.addEventListener("click", () => {
    void check();
  });

  quitButton.addEventListener("click", () => {
    if (bridge === undefined) {
      window.close();
      return;
    }
    void bridge.quit();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const headers = readHeaders();
    if (headers === null) setStatus(t("Invalid custom headers"), "error");
    else void save(serverUrl.value, headers);
  });

  async function init() {
    if (bridge === undefined) {
      setStatus(t("Setup bridge unavailable."), "error");
      setBusy(true);
      return;
    }

    setBusy(true);
    try {
      const state = await bridge.state();
      if (state === null) throw new Error("Setup is not active");
      if (state.saved !== null && state.saved.mode === "existing") {
        serverUrl.value = state.saved.serverUrl;
        if (state.saved.headers) {
          serverHeaders.value = Object.entries(state.saved.headers)
            .map(([name, value]) => `${name}: ${value}`)
            .join("\n");
          serverHeadersSection.open = true;
        }
      }
      setBusy(false);
      if (state.error) setStatus(state.error, "error");
      serverUrl.focus();
    } catch {
      setStatus(t("Setup could not start. Quit Anviq Agents and try again."), "error");
      setBusy(true);
    }
  }

  void init();
})();
