for (const button of document.querySelectorAll("button[data-copy]")) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy)
      button.textContent = "Copied"
    } catch {
      const code = button.parentElement.querySelector("code")
      getSelection().selectAllChildren(code)
      button.textContent = "Selected"
    }
    setTimeout(() => { button.textContent = "Copy" }, 1800)
  })
}

const clickyID = document.currentScript.dataset.clickyId
// Clicky reads custom fields and campaigns separately from the page URL override.
if (
  clickyID &&
  location.origin === "https://ai-wrap.com" &&
  location.pathname === "/" &&
  !/utm_custom/i.test(location.search) &&
  !/utm_campaign|^#_heatmap/i.test(location.hash) &&
  (!document.referrer || document.referrer === new URL(document.referrer).origin + "/")
) {
  window.clicky_custom = {
    href: "/",
    cookies_disable: 1,
    sticky_data_disable: 1,
    outbound_disable: 1,
    history_disable: 1,
    heatmap_disable: 1,
    ping_disable: 1,
  }
  const tracker = document.createElement("script")
  tracker.async = true
  tracker.dataset.id = clickyID
  tracker.src = "https://static.getclicky.com/js"
  document.head.appendChild(tracker)
}
