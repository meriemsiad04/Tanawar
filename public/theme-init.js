(function () {
  try {
    var root = document.documentElement;
    var t = localStorage.getItem("theme");
    if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches)) root.classList.add("dark");
    var f = localStorage.getItem("fontSize");
    if (f === "small" || f === "large") root.setAttribute("data-font-size", f);
    if (localStorage.getItem("reduceMotion") === "1") root.setAttribute("data-reduce-motion", "");
    var l = localStorage.getItem("lang");
    if (l === "fr" || l === "ar") { root.lang = l; root.dir = l === "ar" ? "rtl" : "ltr"; }
  } catch {}
})();
