/* global document, URL */
/* The enquiry widget (roadmap R1-M6). A college adds one line to any page of its own site:
     <script src="https://admissions.example.edu/widget.js" data-programme="bsc-physics" data-lang="hi" async></script>
   and a link "Enquire" appears where the line is. It opens the enquiry page in a new tab. The widget makes no request, sets no
   cookie, reads nothing from the page and carries nothing about the visitor: the enquiry itself, with its age question and
   its notice, always happens on our own page, never inside the college's. Optional: data-label, data-lang (en or hi). */
(function () {
  var me = document.currentScript;
  if (!me || !me.src) return;
  var base = new URL(me.src).origin;
  var programme = me.getAttribute("data-programme") || "";
  var hi = me.getAttribute("data-lang") === "hi";
  var q = ["src=widget"];
  if (/^[a-z0-9-]{1,63}$/.test(programme)) q.push("programme=" + programme);
  if (hi) q.push("lang=hi");
  var a = document.createElement("a");
  a.href = base + "/enquire?" + q.join("&");
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = me.getAttribute("data-label") || (hi ? "पूछताछ करें" : "Enquire");
  a.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:0 18px;border-radius:4px;background:#702846;color:#fff;font:600 15.5px/1.2 system-ui,sans-serif;text-decoration:none";
  me.parentNode.insertBefore(a, me.nextSibling);
})();
