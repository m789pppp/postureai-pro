// tag.html: the Posmoz calibration code shown on a phone screen, for people without the
// printed card. Held flat on the forehead like the card, it gives the laptop camera's
// focal length (the same maths as the card; the code's size on screen is not needed),
// so the distance read from the eye (iris) is in real centimetres.
import { tagSvg, CARD_TAG_ID } from "../features/analysis/cardDetector.js";

const en = new URLSearchParams(location.search).get("lang") === "en";
document.documentElement.lang = en ? "en" : "ar";
document.documentElement.dir = en ? "ltr" : "rtl";
document.getElementById("tag").innerHTML = tagSvg(CARD_TAG_ID).replace("<svg ", '<svg shape-rendering="crispEdges" ');
document.getElementById("say").innerHTML = en
  ? "<b>Turn the screen brightness all the way up.</b> Hold the phone flat on your forehead, screen facing the laptop camera, and follow the steps on the laptop."
  : "<b>علّي إضاءة الشاشة للآخر.</b> امسك الموبايل مفرود على جبهتك والشاشة ناحية كاميرا اللابتوب، وكمّل الخطوات على اللابتوب.";

// Keep the screen on while the code is shown (supported browsers only).
const wake = () => navigator.wakeLock?.request("screen").catch(() => {});
wake();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") wake(); });
