// Swagger UI runs this script in the browser when it mounts the toolbar.
export function swaggerLogoScript(development: boolean) {
  const source = development
    ? "http://localhost:3000/coregenie.svg"
    : "/coregenie.svg";
  return `(() => {
    function replaceLogo() {
      const toolbar = document.querySelector(".topbar-wrapper");
      if (!toolbar) return false;
      const logo = document.createElement("img");
      logo.src = ${JSON.stringify(source)};
      logo.width = 200;
      toolbar.replaceChildren(logo);
      return true;
    }
    if (replaceLogo()) return;
    const observer = new MutationObserver(() => {
      if (replaceLogo()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  })();`;
}
